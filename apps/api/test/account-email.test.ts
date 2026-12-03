import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../src/db/client.js';
import { outbox } from '../src/email/index.js';
import { hashPassword } from '../src/lib/crypto.js';
import { sendPaymentFailedEmail, upsertSubscription } from '../src/services/billing.js';
import type { App } from '../src/app.js';
import { getApp, login } from './helpers.js';

/** 3 Dec 2026 email audit: welcome, verification by code, forgot / change password, change email, payment failed. */
let app: App;
beforeAll(async () => {
  app = await getApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  outbox.length = 0;
});

const mail = (type: string, to?: string) => outbox.filter((m) => m.type === type && (!to || m.to === to));
const linkToken = (text: string, path: string) => new RegExp(`${path}\\?token=([A-Za-z0-9_%-]+)`).exec(text)?.[1];
const sessionsOf = async (userId: string) => (await db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId))).length;
const fresh = () => `acct-${randomUUID().slice(0, 8)}@test.dev`;
const post = (url: string, payload: object, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url, payload, headers });

async function withPassword(pw = 'correct horse battery') {
  const s = await login(fresh());
  await db.update(schema.users).set({ passwordHash: await hashPassword(pw) }).where(eq(schema.users.id, s.user.id));
  return s;
}

describe('sign-up', () => {
  it('creates an account only with the code emailed to that address (the address is verified), then sends one welcome email', async () => {
    const email = fresh();
    expect((await post('/v1/auth/request-code', { email })).statusCode).toBe(200);
    const code = /\b(\d{6})\b/.exec(mail('sign_in_code', email)[0]!.subject)![1]!;
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await post('/v1/auth/verify-code', { email, code: wrong })).statusCode).toBe(400);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, email))).toHaveLength(0); // no account without the code
    const ok = await post('/v1/auth/verify-code', { email, code, displayName: 'Visit evil.example now' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().isNew).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const welcome = mail('welcome', email);
    expect(welcome).toHaveLength(1);
    expect(welcome[0]!.text).not.toContain('evil'); // the typed name never goes in
    // Signing in again: no second welcome.
    outbox.length = 0;
    await post('/v1/auth/request-code', { email });
    const again = /\b(\d{6})\b/.exec(mail('sign_in_code', email)[0]!.subject)![1]!;
    expect((await post('/v1/auth/verify-code', { email, code: again })).json().isNew).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(mail('welcome', email)).toHaveLength(0);
  });
});

describe('forgot password', () => {
  it('answers the same whether or not the account exists, and emails a link only to a real account', async () => {
    const s = await withPassword();
    const real = await post('/v1/auth/password-reset', { email: s.user.email });
    const none = await post('/v1/auth/password-reset', { email: fresh() });
    expect(real.statusCode).toBe(200);
    expect(none.statusCode).toBe(200);
    expect(real.json()).toEqual(none.json());
    expect(outbox.filter((m) => m.type === 'password_reset').map((m) => m.to)).toEqual([s.user.email]);
  });

  it('the link sets a new password once, signs out every device, and tells the owner', async () => {
    const s = await withPassword();
    const other = await login(s.user.email); // a second device
    expect(await sessionsOf(s.user.id)).toBe(2);
    await post('/v1/auth/password-reset', { email: s.user.email });
    const token = decodeURIComponent(linkToken(mail('password_reset')[0]!.text, '/login/reset-password')!);
    const done = await post('/v1/auth/password-reset/confirm', { token, password: 'a brand new password' });
    expect(done.statusCode).toBe(200);
    expect(await sessionsOf(s.user.id)).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: other.headers })).json().user ?? null).toBeNull();
    expect(mail('password_changed', s.user.email)).toHaveLength(1);
    expect((await post('/v1/auth/password-login', { email: s.user.email, password: 'a brand new password' })).statusCode).toBe(200);
    expect((await post('/v1/auth/password-login', { email: s.user.email, password: 'correct horse battery' })).statusCode).toBe(400);
    // Works once.
    expect((await post('/v1/auth/password-reset/confirm', { token, password: 'yet another password' })).statusCode).toBe(400);
  });

  it('expires after an hour, and at most 3 links per hour are sent', async () => {
    const s = await withPassword();
    await post('/v1/auth/password-reset', { email: s.user.email });
    const token = decodeURIComponent(linkToken(mail('password_reset')[0]!.text, '/login/reset-password')!);
    await db.update(schema.accountTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.accountTokens.userId, s.user.id));
    expect((await post('/v1/auth/password-reset/confirm', { token, password: 'a brand new password' })).statusCode).toBe(400);
    const [row] = await db.select().from(schema.accountTokens).where(eq(schema.accountTokens.userId, s.user.id));
    expect(row!.tokenHash).not.toContain(token); // only the hash is stored
    expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBeLessThanOrEqual(60 * 60_000 + 1000);
    // Two more links this hour makes three: the next request still answers ok but sends nothing.
    for (let i = 0; i < 2; i++) await db.insert(schema.accountTokens).values({ userId: s.user.id, purpose: 'password_reset', tokenHash: `t-${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000) });
    outbox.length = 0;
    const r = await post('/v1/auth/password-reset', { email: s.user.email });
    expect(r.statusCode).toBe(200);
    expect(mail('password_reset')).toHaveLength(0);
  });
});

describe('change password', () => {
  it('needs the current password, keeps this device, signs out the others and emails the owner', async () => {
    const s = await withPassword();
    await login(s.user.email);
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/v1/me/password', payload, headers: s.headers });
    expect((await put({ password: 'a brand new password', current: 'wrong password' })).statusCode).toBe(400);
    expect((await put({ password: 'a brand new password', current: 'correct horse battery' })).statusCode).toBe(200);
    expect(await sessionsOf(s.user.id)).toBe(1);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: s.headers })).json().user.id).toBe(s.user.id);
    expect(mail('password_changed', s.user.email)).toHaveLength(1);
  });
});

describe('change email', () => {
  it('needs the current password, confirms the new address by link, tells the old address and signs out everywhere', async () => {
    const s = await withPassword();
    const next = fresh();
    const change = (payload: object) => app.inject({ method: 'POST', url: '/v1/me/email', payload, headers: s.headers });
    expect((await change({ email: next, current: 'wrong password' })).statusCode).toBe(400);
    expect((await change({ email: next })).statusCode).toBe(400);
    expect(mail('email_change_confirm')).toHaveLength(0);
    expect((await change({ email: next, current: 'correct horse battery' })).statusCode).toBe(200);
    // Nothing changes until the new address confirms.
    expect((await db.select().from(schema.users).where(eq(schema.users.id, s.user.id)))[0]!.email).toBe(s.user.email);
    const sent = mail('email_change_confirm', next);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toContain(s.user.email); // the account's address is never shown to the new one
    const token = decodeURIComponent(linkToken(sent[0]!.text, '/login/confirm-email')!);
    const ok = await post('/v1/auth/email-change/confirm', { token });
    expect(ok.statusCode).toBe(200);
    expect((await db.select().from(schema.users).where(eq(schema.users.id, s.user.id)))[0]!.email).toBe(next);
    expect(await sessionsOf(s.user.id)).toBe(0);
    const told = mail('email_changed', s.user.email);
    expect(told).toHaveLength(1);
    expect(told[0]!.text).not.toContain(next); // the new address isn't sent to the old one either
    expect((await post('/v1/auth/email-change/confirm', { token })).statusCode).toBe(400); // once only
  });

  it('an address that already has an account: same answer, nothing changes, that address gets a fixed notice', async () => {
    const s = await withPassword();
    const owner = await login(fresh());
    const r = await app.inject({ method: 'POST', url: '/v1/me/email', payload: { email: owner.user.email, current: 'correct horse battery' }, headers: s.headers });
    expect(r.statusCode).toBe(200);
    expect(mail('email_change_confirm')).toHaveLength(0);
    expect(mail('email_change_taken', owner.user.email)).toHaveLength(1);
    expect(await db.select().from(schema.accountTokens).where(and(eq(schema.accountTokens.userId, s.user.id), eq(schema.accountTokens.purpose, 'email_change')))).toHaveLength(1);
  });

  it('an account without a password proves it is the owner with a code sent to the current address', async () => {
    const s = await login(fresh());
    const next = fresh();
    expect((await app.inject({ method: 'POST', url: '/v1/me/email', payload: { email: next }, headers: s.headers })).statusCode).toBe(400);
    await post('/v1/auth/request-code', { email: s.user.email });
    const code = /\b(\d{6})\b/.exec(mail('sign_in_code', s.user.email)[0]!.subject)![1]!;
    expect((await app.inject({ method: 'POST', url: '/v1/me/email', payload: { email: next, code }, headers: s.headers })).statusCode).toBe(200);
    expect(mail('email_change_confirm', next)).toHaveLength(1);
  });
});

describe('payment failed', () => {
  it('a Plus, Business or Brand subscription going past_due sends one "update your card" email per billing period', async () => {
    for (const plan of ['plus', 'business', 'brand'] as const) {
      const s = await login(fresh());
      const org = plan === 'plus' ? null : (await db.insert(schema.organizations).values({ slug: `pf-${randomUUID().slice(0, 8)}`, name: 'Org' }).returning())[0]!.id;
      const base = { stripeSubscriptionId: `sub_pf_${randomUUID().slice(0, 12)}`, plan, interval: 'month' as const, userId: s.user.id, orgId: org, currentPeriodEnd: new Date(Date.now() + 20 * 86400_000), cancelAtPeriodEnd: false };
      await upsertSubscription({ ...base, status: 'active' });
      expect(mail('payment_failed')).toHaveLength(0);
      await upsertSubscription({ ...base, status: 'past_due' });
      await upsertSubscription({ ...base, status: 'past_due' }); // Stripe sends more updates while it retries
      expect(await sendPaymentFailedEmail({ ...base, userId: s.user.id })).toBe(false); // invoice.payment_failed for the same period
      const sent = mail('payment_failed', s.user.email);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.subject).toMatch(/update your card/i);
      expect(sent[0]!.text).toContain(plan === 'plus' ? '/dashboard/billing' : '/dashboard/orgs');
      outbox.length = 0;
    }
  });
});
