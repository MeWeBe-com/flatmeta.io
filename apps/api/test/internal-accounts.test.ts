import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis, redis, subscriber } from '../src/lib/redis.js';
import { boardKeyFor, top } from '../src/game/leaderboards.js';
import { LIVE_CHANNEL, publishActivity } from '../src/game/activity.js';
import { isInternalAccount } from '../src/lib/internal-accounts.js';
import type { App } from '../src/app.js';
import { getApp, login } from './helpers.js';

/**
 * 9 Dec 2026 (Aku, first impression #8): the home page Live panel showed "FlatMeta QA unlocked Founder". Staff and QA
 * accounts are recorded but never in the public feed, neither in /v1/world/activity nor on the live channel.
 */
let app: App;
beforeAll(async () => {
  app = await getApp();
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await closeRedis();
});

describe('internal accounts', () => {
  it('QA prefix, internal domain and staff roles are internal; customers are not', () => {
    expect(isInternalAccount({ email: 'flatmeta-qa-kx1onk58@euploading.com' })).toBe(true);
    expect(isInternalAccount({ email: 'FlatMeta-QA-ABC@Example.com' })).toBe(true);
    expect(isInternalAccount({ email: 'najam@mewebe.com' })).toBe(true);
    expect(isInternalAccount({ email: 'someone@gmail.com', role: 'admin' })).toBe(true);
    expect(isInternalAccount({ email: 'someone@gmail.com', role: 'user' })).toBe(false);
    expect(isInternalAccount({ email: 'qa-fan@notmewebe.com' })).toBe(false);
    expect(isInternalAccount({ email: 'Someone+QA@gmail.com' })).toBe(true);
    expect(isInternalAccount({ email: 'someone+qatar@gmail.com' })).toBe(false);
  });

  it('their activity stays out of /v1/world/activity and is not broadcast; a customer\'s still shows', async () => {
    const tag = randomUUID().slice(0, 8);
    const qa = await login(`flatmeta-qa-${tag}@euploading.com`);
    const staff = await login(`staff-${tag}@mewebe.com`);
    const admin = await login(`admin-${tag}@test.dev`, 'admin');
    const customer = await login(`fan-${tag}@test.dev`);

    const sub = subscriber();
    const heard: string[] = [];
    await sub.subscribe(LIVE_CHANNEL());
    sub.on('message', (_c, m) => heard.push((JSON.parse(m) as { activity: { actorUserId: string } }).activity.actorUserId));
    for (const u of [qa, staff, admin, customer]) await publishActivity({ kind: 'achievement', actorUserId: u.user.id, payload: { key: 'founder', name: 'Founder' } });
    await new Promise((r) => setTimeout(r, 300));
    await sub.unsubscribe(LIVE_CHANNEL());

    expect(heard).toContain(customer.user.id);
    for (const u of [qa, staff, admin]) expect(heard).not.toContain(u.user.id);

    const res = await app.inject({ url: '/v1/world/activity?limit=50' });
    expect(res.statusCode).toBe(200);
    const actors = (res.json() as { activity: { actorUserId: string | null }[] }).activity.map((a) => a.actorUserId);
    expect(actors).toContain(customer.user.id);
    for (const u of [qa, staff, admin]) expect(actors).not.toContain(u.user.id);
  });

  it('XP boards (and the explorers count) leave out staff and QA accounts (0028)', async () => {
    const tag = randomUUID().slice(0, 8);
    const qa = await login(`flatmeta-qa-${tag}@euploading.com`);
    const admin = await login(`admin2-${tag}@test.dev`, 'admin');
    const customer = await login(`fan2-${tag}@test.dev`);
    // Highest XP in the table so all three would be in the top 100.
    for (const u of [qa, admin, customer]) await db.update(schema.users).set({ xp: 9_000_000 }).where(eq(schema.users.id, u.user.id));
    await redis.del(boardKeyFor('xp'));
    const ids = (await top('xp', { limit: 100 })).rows.map((r) => r.user?.id);
    expect(ids).toContain(customer.user.id);
    for (const u of [qa, admin]) expect(ids).not.toContain(u.user.id);
    const res = await app.inject({ url: '/v1/leaderboards/xp' });
    expect(res.statusCode).toBe(200);
    expect(JSON.stringify(res.json())).not.toContain(qa.user.id);
    // Explorers: a new QA or staff account does not raise the count; a new customer does.
    const explorers = async () => (await app.inject({ url: '/v1/world/stats' })).json().explorers as number;
    const before = await explorers();
    await login(`flatmeta-qa-x${tag}@euploading.com`);
    await login(`staff2-${tag}@test.dev`, 'moderator');
    expect(await explorers()).toBe(before);
    await login(`fan3-${tag}@test.dev`);
    expect(await explorers()).toBe(before + 1);
    for (const u of [qa, admin, customer]) await db.update(schema.users).set({ xp: 0 }).where(eq(schema.users.id, u.user.id));
    await redis.del(boardKeyFor('xp'));
  });
});
