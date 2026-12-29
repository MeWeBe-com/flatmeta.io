import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { db, schema } from '../db/client.js';
import { internalUserSql } from '../lib/internal-accounts.js';
import { logger } from '../lib/logger.js';
import { key, redis } from '../lib/redis.js';
import { addDays, dayKey, weekKey } from './dates.js';
import { awardXp, unlock } from './engine.js';
import { notify, publishActivity } from './activity.js';

/**
 * Y3.0 (23 Dec 2026, owner: "more gamified, like the original brief"): the daily and weekly loops of brief §8.
 *   - Plot of the Day: the plot people loved most in the last 24 hours (likes ×3, guestbook notes from others ×2,
 *     waves ×1, visits ×1). The owner gets XP and the "Plot of the Day" badge; the map and /leaderboards show it.
 *   - Weekly Top 10: when the week turns, the ten players with the most XP last week get XP and the "Top 10" badge.
 * Staff, QA, banned and reserved company plots never take part. Picks are idempotent (one per day / week).
 */

export const POTD_XP = 100;
export const WEEKLY_TOP10_XP = 150;
const potdKey = (day: string) => key('game', 'potd', day);
const weekDoneKey = (week: string) => key('game', 'top10', week);

export interface PlotOfTheDay {
  day: string;
  score: number;
  plot: { id: string; slug: string; title: string; thumbUrl: string | null; coverImageUrl: string | null; countryCode: string | null; centerLat: number; centerLng: number; ownerUsername: string | null };
}

/** The candidates' scores for the 24 hours before `now` (exported for tests). */
export async function scorePlots(now = new Date(), exclude: string[] = []) {
  const since = new Date(now.getTime() - 24 * 3600_000);
  const P = schema.plots;
  const U = schema.users;
  const today = dayKey(now);
  const yesterday = addDays(today, -1);
  const score = sql<number>`(
      3 * (select count(*) from plot_likes l where l.plot_id = ${P.id} and l.created_at >= ${since} and l.created_at < ${now})
    + 2 * (select count(*) from guestbook_entries g where g.plot_id = ${P.id} and g.created_at >= ${since} and g.created_at < ${now} and g.user_id is distinct from ${P.ownerUserId})
    + (select count(*) from waves w where w.plot_id = ${P.id} and w.created_at >= ${since} and w.created_at < ${now})
    + coalesce((select sum(v.visits) from plot_visit_days v where v.plot_id = ${P.id} and v.day in (${yesterday}, ${today})), 0)
  )::int`;
  return db
    .select({ id: P.id, slug: P.slug, title: P.title, thumbUrl: P.thumbUrl, coverImageUrl: P.coverImageUrl, countryCode: P.countryCode, centerLat: P.centerLat, centerLng: P.centerLng, ownerUserId: P.ownerUserId, ownerUsername: U.username, score })
    .from(P)
    .innerJoin(U, eq(U.id, P.ownerUserId))
    .where(
      and(
        eq(P.status, 'active'),
        sql`${P.publishedAt} is not null`,
        inArray(P.kind, ['standard', 'homestead', 'landmark']),
        eq(P.moderationStatus, 'ok'),
        isNull(U.bannedAt),
        sql`not ${internalUserSql(U)}`,
        ...(exclude.length ? [sql`${P.id} not in (${sql.join(exclude.map((id) => sql`${id}`), sql`, `)})`] : []),
      ),
    )
    .orderBy(desc(score), desc(P.likesCount), desc(P.publishedAt))
    .limit(5);
}

/** Winners of the last 7 days (no plot wins twice in a week). */
async function recentWinners(day: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 1; i <= 7; i++) {
    const v = await redis.get(potdKey(addDays(day, -i)));
    if (v && v !== 'none') out.push((JSON.parse(v) as PlotOfTheDay).plot.id);
  }
  return out;
}

/**
 * Today's Plot of the Day, picked on first use (the worker picks it just after midnight UTC; a read before that picks
 * it too). Exactly one caller wins the pick and rewards the owner. null when nobody earned it (no activity).
 */
export async function plotOfTheDay(now = new Date()): Promise<PlotOfTheDay | null> {
  const day = dayKey(now);
  const have = await redis.get(potdKey(day));
  if (have) return have === 'none' ? null : (JSON.parse(have) as PlotOfTheDay);
  const lock = key('game', 'potd-lock', day);
  if ((await redis.set(lock, '1', 'EX', 60, 'NX')) !== 'OK') return null; // someone else is picking right now
  try {
    const [best] = await scorePlots(now, await recentWinners(day));
    if (!best || best.score <= 0) {
      // Checked again in a minute (the query is cheap): a quiet morning still gets a Plot of the Day once someone cares.
      await redis.set(potdKey(day), 'none', 'EX', 60);
      return null;
    }
    const pick: PlotOfTheDay = { day, score: best.score, plot: { id: best.id, slug: best.slug, title: best.title, thumbUrl: best.thumbUrl, coverImageUrl: best.coverImageUrl, countryCode: best.countryCode, centerLat: best.centerLat, centerLng: best.centerLng, ownerUsername: best.ownerUsername } };
    await redis.set(potdKey(day), JSON.stringify(pick), 'EX', 9 * 86400);
    if (best.ownerUserId) {
      await awardXp(best.ownerUserId, 'plot_of_the_day', POTD_XP, { ref: best.id });
      await unlock(best.ownerUserId, 'plot-of-the-day');
      await notify(best.ownerUserId, 'plot_of_the_day', { plotId: best.id, slug: best.slug, title: best.title, xp: POTD_XP });
      await publishActivity({ kind: 'plot_of_the_day', actorUserId: best.ownerUserId, plotId: best.id, countryCode: best.countryCode, lat: best.centerLat, lng: best.centerLng, payload: { title: best.title, slug: best.slug } });
    }
    return pick;
  } finally {
    await redis.del(lock);
  }
}

/** Monday and Sunday (exclusive end) of the ISO week before `now`, as YYYY-MM-DD. */
export function lastWeek(now = new Date()): { week: string; from: string; to: string } {
  const today = dayKey(now);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = Monday
  const thisMonday = addDays(today, -dow);
  const from = addDays(thisMonday, -7);
  return { week: weekKey(new Date(`${from}T12:00:00Z`)), from, to: thisMonday };
}

/** Last week's ten players with the most XP (staff, QA and banned accounts left out). */
export async function weeklyTop(now = new Date(), limit = 10) {
  const { from, to } = lastWeek(now);
  const X = schema.xpEvents;
  const U = schema.users;
  const total = sql<number>`sum(${X.amount})::int`;
  return db
    .select({ userId: X.userId, username: U.username, xp: total })
    .from(X)
    .innerJoin(U, eq(U.id, X.userId))
    // Badge XP itself doesn't count, so winning can't feed next week's ranking.
    .where(and(gte(X.day, from), lt(X.day, to), sql`${X.kind} <> 'weekly_top10'`, isNull(U.bannedAt), sql`not ${internalUserSql(U)}`))
    .groupBy(X.userId, U.username)
    .having(sql`sum(${X.amount}) > 0`)
    .orderBy(desc(total), X.userId)
    .limit(limit);
}

/** Rewards last week's top 10 once (the worker runs it on Monday; safe to run again). */
export async function rewardWeeklyTop10(now = new Date()) {
  const { week } = lastWeek(now);
  if ((await redis.set(weekDoneKey(week), '1', 'EX', 60 * 86400, 'NX')) !== 'OK') return { week, rewarded: 0, skipped: 'already done' };
  const rows = await weeklyTop(now);
  let rank = 0;
  for (const r of rows) {
    rank++;
    try {
      await awardXp(r.userId, 'weekly_top10', WEEKLY_TOP10_XP, { ref: week });
      await unlock(r.userId, 'weekly-top-10');
      await notify(r.userId, 'weekly_top10', { week, rank, xp: WEEKLY_TOP10_XP });
    } catch (err) {
      logger.warn({ err: (err as Error).message, userId: r.userId }, 'weekly top 10 reward failed');
    }
  }
  if (rows.length) await publishActivity({ kind: 'weekly_top10', actorUserId: rows[0]!.userId, payload: { week, winners: rows.map((r) => r.username) } });
  return { week, rewarded: rows.length };
}

/**
 * Trendsetter ("Have a plot in the top 10 of its country"): it was a special badge nothing ever unlocked. Every hour
 * (with the Plot of the Day job), the owners of each country's ten most-liked public plots get it (once).
 */
export async function rewardTrendsetters(): Promise<{ owners: number }> {
  const P = schema.plots;
  const U = schema.users;
  const rows = await db
    .select({ userId: P.ownerUserId, country: P.countryCode })
    .from(P)
    .innerJoin(U, eq(U.id, P.ownerUserId))
    .where(and(eq(P.status, 'active'), sql`${P.publishedAt} is not null`, sql`${P.likesCount} > 0`, sql`${P.countryCode} is not null`, inArray(P.kind, ['standard', 'homestead', 'landmark']), eq(P.moderationStatus, 'ok'), isNull(U.bannedAt), sql`not ${internalUserSql(U)}`))
    .orderBy(P.countryCode, desc(P.likesCount), P.publishedAt);
  const perCountry = new Map<string, number>();
  const owners = new Set<string>();
  for (const r of rows) {
    const n = (perCountry.get(r.country!) ?? 0) + 1;
    perCountry.set(r.country!, n);
    if (n <= 10 && r.userId) owners.add(r.userId);
  }
  const have = owners.size ? new Set((await db.select({ u: schema.userAchievements.userId }).from(schema.userAchievements).where(and(eq(schema.userAchievements.key, 'trendsetter'), inArray(schema.userAchievements.userId, [...owners])))).map((r) => r.u)) : new Set<string>();
  let n = 0;
  for (const id of owners) {
    if (have.has(id)) continue;
    await unlock(id, 'trendsetter').catch(() => undefined);
    n++;
  }
  return { owners: n };
}

/** The hourly game job: today's Plot of the Day (if not picked yet) and new Trendsetters. */
export async function hourlyGame() {
  const pick = await plotOfTheDay();
  const trend = await rewardTrendsetters();
  return { plotOfTheDay: pick?.plot.slug ?? null, trendsetters: trend.owners };
}

