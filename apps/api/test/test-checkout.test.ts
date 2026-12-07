// A Stripe test key and webhook secret, set before the config module loads (never real values).
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy_for_test_checkout';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_checkout_secret';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Stripe from 'stripe';
import { sql } from 'drizzle-orm';
import type { App } from '../src/app.js';

/**
 * The hidden live test purchase (services/test-checkout.ts): 1 USD through Checkout with inline price_data, only on
 * production with a live key and the right token, and the webhook never fulfils it (paid or refunded).
 * Stripe is a small fake client; webhooks are signed for real.
 */
let app: App;
let h: typeof import('./helpers.js');
let dbm: typeof import('../src/db/client.js');
let billing: typeof import('../src/services/billing.js');
let cfg: typeof import('../src/config.js');
let tc: typeof import('../src/services/test-checkout.js');

const signer = new Stripe('sk_test_dummy_for_test_checkout');
const calls: { method: string; args: unknown }[] = [];
const fake = {
  webhooks: signer.webhooks,
  checkout: { sessions: { create: async (args: unknown) => (calls.push({ method: 'checkout.sessions.create', args }), { id: 'cs_live_fake', url: 'https://checkout.stripe.com/c/pay/cs_live_fake' }) } },
};
let saved: { APP_ENV: string; KEY: string | undefined };
const live = () => Object.assign(cfg.config, { APP_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_dummy_never_real' });
const offline = () => Object.assign(cfg.config, { APP_ENV: saved.APP_ENV, STRIPE_SECRET_KEY: saved.KEY });

beforeAll(async () => {
  h = await import('./helpers.js');
  dbm = await import('../src/db/client.js');
  billing = await import('../src/services/billing.js');
  cfg = await import('../src/config.js');
  tc = await import('../src/services/test-checkout.js');
  app = await h.getApp();
  billing.setStripeClientForTests(fake as unknown as Partial<Stripe>);
  saved = { APP_ENV: cfg.config.APP_ENV, KEY: cfg.config.STRIPE_SECRET_KEY };
});
afterAll(async () => {
  offline();
  billing.setStripeClientForTests(null);
  await app.close();
  await dbm.pool.end();
  const { closeRedis } = await import('../src/lib/redis.js');
  await closeRedis();
});
beforeEach(() => {
  calls.length = 0;
  offline();
});

function webhook(type: string, object: Record<string, unknown>) {
  const payload = JSON.stringify({ id: `evt_${type}_${Date.now()}_${Math.random()}`, object: 'event', type, data: { object } });
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_checkout_secret' });
  return app.inject({ method: 'POST', url: '/v1/stripe/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': header }, payload });
}
const counts = async () => {
  const r = await dbm.db.execute(sql`select (select count(*)::int from orders) o, (select count(*)::int from subscriptions) s, (select count(*)::int from plots) p, (select coalesce(sum(ai_credits_bonus),0)::int from users) c`);
  return r.rows[0];
};

describe('hidden live test checkout', () => {
  it('the token is 32 hex characters derived from SESSION_SECRET, and changes with it', () => {
    expect(tc.testCheckoutToken()).toMatch(/^[a-f0-9]{32}$/);
    expect(tc.testCheckoutToken('another-secret')).not.toBe(tc.testCheckoutToken());
    expect(tc.testCheckoutPath()).toBe(`/checkout/test/${tc.testCheckoutToken()}`);
  });

  it('404 everywhere but production with a live key, and for any other token', async () => {
    const good = tc.testCheckoutToken();
    expect((await app.inject({ url: `/v1/billing/test-checkout/${good}` })).statusCode).toBe(404); // test key, not production
    cfg.config.APP_ENV = 'production'; // production but a test key
    expect((await app.inject({ url: `/v1/billing/test-checkout/${good}` })).statusCode).toBe(404);
    live();
    expect((await app.inject({ url: `/v1/billing/test-checkout/${'0'.repeat(32)}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/v1/billing/test-checkout/${good.slice(0, 31)}x`, payload: {} })).statusCode).toBe(404);
    const ok = await app.inject({ url: `/v1/billing/test-checkout/${good}` });
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body)).toEqual({ ok: true, amountCents: 100, currency: 'usd' });
    expect(ok.headers['x-robots-tag']).toMatch(/noindex/);
    expect(calls).toHaveLength(0);
  });

  it('starts a 1 USD Checkout with inline price_data and test_purchase metadata; no customer, no product', async () => {
    live();
    const res = await app.inject({ method: 'POST', url: `/v1/billing/test-checkout/${tc.testCheckoutToken()}`, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).url).toBe('https://checkout.stripe.com/c/pay/cs_live_fake');
    const args = calls[0]!.args as Stripe.Checkout.SessionCreateParams;
    expect(args.mode).toBe('payment');
    expect(args.line_items).toEqual([{ quantity: 1, price_data: expect.objectContaining({ currency: 'usd', unit_amount: 100 }) }]);
    expect(args.line_items![0]!.price).toBeUndefined();
    expect(args.metadata).toMatchObject({ test_purchase: 'true', venture: 'flatmeta' });
    expect(args.payment_intent_data?.metadata).toMatchObject({ test_purchase: 'true', venture: 'flatmeta' });
    expect(args.customer).toBeUndefined();
    expect(args.client_reference_id).toBeUndefined();
    expect(args.success_url).toContain(`${tc.testCheckoutPath()}?result=paid`);
  });

  it('the webhook records the paid test purchase and its refund, and fulfils nothing', async () => {
    const before = await counts();
    const session = { id: 'cs_live_fake', object: 'checkout.session', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_test_purchase', amount_total: 100, metadata: { test_purchase: 'true', venture: 'flatmeta', kind: 'live_test' } };
    expect((await webhook('checkout.session.completed', session)).statusCode).toBe(200);
    const refund = { id: 'ch_test_purchase', object: 'charge', payment_intent: 'pi_test_purchase', amount_refunded: 100, refunded: true, metadata: { test_purchase: 'true', venture: 'flatmeta', kind: 'live_test' } };
    expect((await webhook('charge.refunded', refund)).statusCode).toBe(200);
    expect((await webhook('checkout.session.expired', { ...session, id: 'cs_live_other', payment_status: 'unpaid' })).statusCode).toBe(200);
    expect(await counts()).toEqual(before); // no order, subscription, plot or credits
    const log = await tc.testPurchases();
    expect(log[0]).toMatchObject({ event: 'charge.refunded', paymentIntent: 'pi_test_purchase', refundedCents: 100, refunded: 1 });
    expect(log[1]).toMatchObject({ event: 'checkout.session.completed', session: 'cs_live_fake', amountCents: 100, status: 'paid' });
  });

  it('admins see the URL and the recent test purchases on the payments panel (live production only)', async () => {
    live();
    const admin = await h.login(undefined, 'admin');
    const r = await app.inject({ url: '/v1/admin/payments-status', headers: admin.headers });
    expect(r.statusCode).toBe(200);
    const body = JSON.parse(r.body) as { testCheckout: { url: string; recent: unknown[] } | null };
    expect(body.testCheckout?.url).toMatch(new RegExp(`${tc.testCheckoutPath()}$`));
    expect(Array.isArray(body.testCheckout?.recent)).toBe(true);
    const user = await h.login();
    expect((await app.inject({ url: '/v1/admin/payments-status', headers: user.headers })).statusCode).toBe(403);
    offline();
    expect(JSON.parse((await app.inject({ url: '/v1/admin/payments-status', headers: admin.headers })).body).testCheckout).toBeNull();
  });
});
