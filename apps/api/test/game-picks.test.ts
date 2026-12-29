import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis, key, redis } from '../src/lib/redis.js';
import { dayKey } from '../src/game/dates.js';
import { hourlyGame, lastWeek, plotOfTheDay, POTD_XP, rewardTrendsetters, rewardWeeklyTop10, weeklyTop, WEEKLY_TOP10_XP } from '../src/game/picks.js';
import { addDays, liveStreak } from '../src/game/dates.js';
import { JOBS } from '../src/jobs/maintenance.js';
import type { App } from '../src/app.js';
import { freeRect, getApp, login } from './helpers.js';

/** Y3.0 (owner: "more gamified, like the original brief"): Plot of the Day, Weekly Top 10, XP for decorating. */
let app: App;
beforeAll(async () => {
  app = await getApp();
});
const made: string[] = [];
const fakeXpUsers: string[] = [];
afterAll(async () => {
  // ...nor players with 5,000,000 XP on its leaderboards.
  if (fakeXpUsers.length) await db.delete(schema.xpEvents).where(and(inArray(schema.xpEvents.userId, fakeXpUsers), eq(schema.xpEvents.amount, 5_000_000)));
  // The e2e stack shares this database: don't leave a plot with 900,000 visits (and no image files) to win there.
  if (made.length) await db.delete(schema.plotVisitDays).where(inArray(schema.plotVisitDays.plotId, made));
  await redis.del(key('game', 'potd', dayKey()));
  await app.close();
  await pool.end();
  await closeRedis();
});
const json = (r: { body: string }) => JSON.parse(r.body);
const xpOf = async (id: string) => (await db.select({ xp: schema.users.xp }).from(schema.users).where(eq(schema.users.id, id)))[0]!.xp;
const badges = async (id: string) => (await db.select({ key: schema.userAchievements.key }).from(schema.userAchievements).where(eq(schema.userAchievements.userId, id))).map((r) => r.key);

async function publishedPlot(email?: string) {
  const owner = await login(email);
  const plot = json(await app.inject({ method: 'POST', url: '/v1/plots/claim', headers: owner.headers, payload: { rect: freeRect(), title: `Loved ${randomUUID().slice(0, 6)}` } })).plot as { id: string; slug: string };
  expect((await app.inject({ method: 'POST', url: `/v1/plots/${plot.id}/publish`, headers: owner.headers })).statusCode).toBe(200);
  return { owner, plot };
}

describe('Plot of the Day', () => {
  it('picks the plot people loved most today, rewards its owner once, and never a staff or QA plot', async () => {
    await redis.del(key('game', 'potd', dayKey()));
    const winner = await publishedPlot();
    const qa = await publishedPlot(`flatmeta-qa-${randomUUID().slice(0, 8)}@euploading.com`);
    // Lots of visits today: the QA plot even more, but it may never win.
    made.push(winner.plot.id, qa.plot.id);
    await db.insert(schema.plotVisitDays).values([{ plotId: winner.plot.id, day: dayKey(), visits: 900000 }, { plotId: qa.plot.id, day: dayKey(), visits: 990000 }]);
    const fan = await login();
    expect((await app.inject({ method: 'POST', url: `/v1/plots/${winner.plot.id}/like`, headers: fan.headers })).statusCode).toBe(200);

    const before = await xpOf(winner.owner.user.id);
    const res = await app.inject({ url: '/v1/game/plot-of-the-day' });
    expect(res.statusCode).toBe(200);
    const { pick } = json(res);
    expect(pick).toMatchObject({ day: dayKey(), plot: { id: winner.plot.id, slug: winner.plot.slug } });
    expect(pick.score).toBeGreaterThanOrEqual(900003);
    expect(await xpOf(winner.owner.user.id)).toBe(before + POTD_XP + 100); // the pick + the badge
    expect(await badges(winner.owner.user.id)).toContain('plot-of-the-day');
    const [note] = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, winner.owner.user.id), eq(schema.notifications.kind, 'plot_of_the_day')));
    expect(note).toBeTruthy();
    // Asking again (the hourly job, every visitor) changes nothing.
    expect((await plotOfTheDay())?.plot.id).toBe(winner.plot.id);
    expect(await xpOf(winner.owner.user.id)).toBe(before + POTD_XP + 100);
    expect(await badges(qa.owner.user.id)).not.toContain('plot-of-the-day');
  });
});

describe('Weekly Top 10', () => {
  it('rewards last week\'s ten best players once, without staff or QA accounts', async () => {
    const now = new Date();
    const { from, week } = lastWeek(now);
    await redis.del(key('game', 'top10', week));
    const star = await login();
    const qa = await login(`flatmeta-qa-${randomUUID().slice(0, 8)}@euploading.com`);
    const admin = await login(undefined, 'admin');
    fakeXpUsers.push(star.user.id, qa.user.id, admin.user.id);
    for (const u of [star, qa, admin]) await db.insert(schema.xpEvents).values({ userId: u.user.id, kind: 'visit_plot', amount: 5_000_000, ref: randomUUID(), day: from });
    const top = await weeklyTop(now);
    expect(top[0]!.userId).toBe(star.user.id);
    expect(top.map((r) => r.userId)).not.toContain(qa.user.id);
    expect(top.map((r) => r.userId)).not.toContain(admin.user.id);
    expect(top.length).toBeLessThanOrEqual(10);

    const before = await xpOf(star.user.id);
    const r = await rewardWeeklyTop10(now);
    expect(r.rewarded).toBeGreaterThanOrEqual(1);
    expect(await xpOf(star.user.id)).toBe(before + WEEKLY_TOP10_XP + 150);
    expect(await badges(star.user.id)).toContain('weekly-top-10');
    expect(await rewardWeeklyTop10(now)).toMatchObject({ skipped: 'already done' });
    expect(await xpOf(star.user.id)).toBe(before + WEEKLY_TOP10_XP + 150);
    // The public list shows the same people, with ranks.
    const list = json(await app.inject({ url: '/v1/game/weekly-top' }));
    expect(list.week).toBe(week);
    expect(list.rows[0]).toMatchObject({ rank: 1, user: { id: star.user.id } });
  });
});

describe('decorating your land earns XP', () => {
  it('+5 per plot per day for its owner, at most 3 a day; staff editing someone else\'s plot earn nothing', async () => {
    const owner = await login();
    await db.update(schema.users).set({ plan: 'plus' }).where(eq(schema.users.id, owner.user.id)); // room for 4 plots
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      await db.update(schema.users).set({ homesteadUsed: false }).where(eq(schema.users.id, owner.user.id)); // a free claim each time
      ids.push(json(await app.inject({ method: 'POST', url: '/v1/plots/claim', headers: owner.headers, payload: { rect: freeRect() } })).plot.id);
    }
    const edit = (id: string, headers = owner.headers) => app.inject({ method: 'PATCH', url: `/v1/plots/${id}`, headers, payload: { tagline: `Fresh paint ${randomUUID().slice(0, 4)}` } });
    const start = await xpOf(owner.user.id);
    expect((await edit(ids[0]!)).statusCode).toBe(200);
    expect(await xpOf(owner.user.id)).toBe(start + 5);
    await edit(ids[0]!); // same plot again today: nothing more
    expect(await xpOf(owner.user.id)).toBe(start + 5);
    for (const id of ids.slice(1)) await edit(id);
    expect(await xpOf(owner.user.id)).toBe(start + 15); // three plots a day
    const staff = await login(undefined, 'admin');
    const staffBefore = await xpOf(staff.user.id);
    expect((await edit(ids[0]!, staff.headers)).statusCode).toBe(200);
    expect(await xpOf(staff.user.id)).toBe(staffBefore);
  });
});

describe('29 Dec audit: badges that could never be earned, streak resets, scheduled jobs', () => {
  it('Trendsetter: owners of a country\'s ten most-liked public plots get it (it was never unlocked anywhere)', async () => {
    const { owner, plot } = await publishedPlot();
    // Most-liked in its country by far.
    await db.update(schema.plots).set({ likesCount: 1_000_000, countryCode: 'PT' }).where(eq(schema.plots.id, plot.id)); // ocean test plots have no country
    await rewardTrendsetters();
    expect(await badges(owner.user.id)).toContain('trendsetter');
    const again = await rewardTrendsetters();
    expect(again.owners).toBe(0); // nobody new
    await db.update(schema.plots).set({ likesCount: 0 }).where(eq(schema.plots.id, plot.id));
  });

  it('Homesteader: also when the first plot is a paid 2×2 whose first square was free (Y3.0)', async () => {
    const { headers, user } = await login();
    const res = json(await app.inject({ method: 'POST', url: '/v1/plots/claim', headers, payload: { rect: freeRect(2, 2), title: 'Bigger first' } }));
    const session = new URL(res.checkoutUrl).searchParams.get('session');
    expect(json(await app.inject({ method: 'POST', url: '/v1/billing/mock/complete', headers, payload: { session } })).status).toBe('paid');
    expect(await badges(user.id)).toEqual(expect.arrayContaining(['homesteader', 'first-flag']));
  });

  it('a missed day shows the streak as broken (0) until the next check-in starts a new one', async () => {
    const today = '2026-12-29';
    expect(liveStreak(5, today, today)).toBe(5);
    expect(liveStreak(5, addDays(today, -1), today)).toBe(5); // can still keep it going today
    expect(liveStreak(5, addDays(today, -2), today)).toBe(0);
    expect(liveStreak(5, null, today)).toBe(0);
    const u = await login();
    await db.update(schema.users).set({ streak: 9, lastCheckin: addDays(new Date().toISOString().slice(0, 10), -3) }).where(eq(schema.users.id, u.user.id));
    expect(json(await app.inject({ url: '/v1/me/progress', headers: u.headers })).streak).toBe(0);
    const ci = json(await app.inject({ method: 'POST', url: '/v1/me/checkin', headers: u.headers }));
    expect([ci.checkedIn, ci.streak]).toEqual([true, 1]);
  });

  it('the worker schedules the game jobs (hourly Plot of the Day + Trendsetters, Monday Top 10)', async () => {
    expect(JOBS['plot-of-the-day']).toMatchObject({ pattern: '3 * * * *' });
    expect(JOBS['weekly-top10']).toMatchObject({ pattern: '9 0 * * 1' });
    const r = await JOBS['plot-of-the-day']!.run();
    expect(r).toHaveProperty('trendsetters');
    expect(await hourlyGame()).toHaveProperty('plotOfTheDay');
  });
});
