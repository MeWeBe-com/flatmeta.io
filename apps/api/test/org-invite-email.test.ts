import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis, key, redis } from '../src/lib/redis.js';
import { outbox } from '../src/lib/mail.js';
import { dayKey } from '../src/game/dates.js';
import type { App } from '../src/app.js';
import { getApp, login } from './helpers.js';

/** 1 Dec 2026: the organisation invite email has fixed wording, and each sender has a daily invite cap. */
let app: App;
beforeAll(async () => {
  app = await getApp();
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await closeRedis();
});
const settle = () => new Promise((r) => setTimeout(r, 150));

describe('organisation invites', () => {
  it('the email carries no organisation name, inviter name or other typed text; the link still works', async () => {
    const owner = await login();
    await db.update(schema.users).set({ displayName: 'Mallory Typedname' }).where(eq(schema.users.id, owner.user.id));
    const org = JSON.parse((await app.inject({ method: 'POST', url: '/v1/orgs', headers: owner.headers, payload: { name: 'Acme Totally Real Bank', kind: 'business' } })).body).org;
    const to = `invitee-${Date.now()}@test.dev`;
    const res = await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/invites`, headers: owner.headers, payload: { email: to } });
    expect(res.statusCode).toBe(200);
    await settle();
    const mail = outbox.filter((m) => m.to === to && m.type === 'org_invite');
    expect(mail).toHaveLength(1);
    const all = `${mail[0]!.subject} ${mail[0]!.text}`;
    for (const typed of ['Acme', 'Totally Real Bank', 'Mallory', 'Typedname']) expect(all).not.toContain(typed);
    expect(mail[0]!.text).toMatch(/\/dashboard\/orgs\?invite=/);
    expect(mail[0]!.subject).toBe("You're invited to an organisation on FlatMeta");

    // The invitee sees the organisation after signing in with that address and accepting.
    const token = decodeURIComponent(/invite=([^\s"&]+)/.exec(mail[0]!.text)![1]!);
    const invitee = await login(to);
    const accepted = await app.inject({ method: 'POST', url: '/v1/orgs/invites/accept', headers: invitee.headers, payload: { token } });
    expect(accepted.statusCode).toBe(200);
    expect(JSON.parse(accepted.body).org.name).toBe('Acme Totally Real Bank');
  });

  it('a sender gets at most 20 invites a day', async () => {
    const owner = await login();
    const org = JSON.parse((await app.inject({ method: 'POST', url: '/v1/orgs', headers: owner.headers, payload: { name: 'Cap Test Org', kind: 'business' } })).body).org;
    await redis.set(key('cap', 'org-invite', owner.user.id, dayKey()), '20', 'EX', 3600); // 20 already sent today
    const res = await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/invites`, headers: owner.headers, payload: { email: `cap-${Date.now()}@test.dev` } });
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body).error.code).toBe('daily_limit');
  });
});
