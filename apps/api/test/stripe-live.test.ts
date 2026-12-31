// A Stripe test key and webhook secret, set before the config module loads (never real values).
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy_for_live_readiness';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_live_readiness_secret';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Stripe from 'stripe';
import { and, eq } from 'drizzle-orm';
import type { App } from '../src/app.js';

/**
 * Stripe live-readiness: checkout, webhook signatures, subscription create/update/cancel (including plan
 * changes made in the customer portal), the portal, failed payments, webhook retries, and the test-key guard
 * on production. Stripe itself is replaced by a small fake client; webhooks are signed for real.
 */
let app: App;
let h: typeof import('./helpers.js');
let dbm: typeof import('../src/db/client.js');
let billing: typeof import('../src/services/billing.js');
let outbox: (typeof import('../src/lib/mail.js'))['outbox'];
let cfg: typeof import('../src/config.js');

const signer = new Stripe('sk_test_dummy_for_live_readiness');
const calls: { method: string; args: unknown }[] = [];
let failNextRetrieve = false;
const subs = new Map<string, unknown>();

const fake = {
  // Signature checks use Stripe's real verifier: only API calls are faked.
  webhooks: signer.webhooks,
  customers: { create: async (args: unknown) => (calls.push({ method: 'customers.create', args }), { id: `cus_${calls.length}` }) },
  prices: {
    list: async (args: { lookup_keys: string[] }) => {
      calls.push({ method: 'prices.list', args });
      return { data: args.lookup_keys.map((k) => ({ id: `price_${k}`, lookup_key: k, active: true })) };
    },
  },
  checkout: { sessions: { create: async (args: unknown) => (calls.push({ method: 'checkout.sessions.create', args }), { id: 'cs_test_fake', url: 'https://checkout.stripe.test/c/pay/cs_test_fake' }) } },
  billingPortal: { sessions: { create: async (args: unknown) => (calls.push({ method: 'billingPortal.sessions.create', args }), { url: 'https://billing.stripe.test/p/session/test' }) } },
  subscriptions: {
    retrieve: async (id: string) => {
      if (failNextRetrieve) {
        failNextRetrieve = false;
        throw new Error('Stripe is having a moment');
      }
      return subs.get(id);
    },
  },
  refunds: { create: async (args: unknown) => (calls.push({ method: 'refunds.create', args }), { id: 're_test' }) },
};

beforeAll(async () => {
  h = await import('./helpers.js');
  dbm = await import('../src/db/client.js');
  billing = await import('../src/services/billing.js');
  outbox = (await import('../src/lib/mail.js')).outbox;
  cfg = await import('../src/config.js');
  app = await h.getApp();
  billing.setStripeClientForTests(fake as unknown as Partial<Stripe>);
});
afterAll(async () => {
  billing.setStripeClientForTests(null);
  await app.close();
  await dbm.pool.end();
  await (await import('../src/lib/redis.js')).closeRedis();
});
beforeEach(() => {
  calls.length = 0;
});

const json = (res: { body: string }) => JSON.parse(res.body);
/** The fake Stripe returns one session id for every checkout; orders keep it unique, so the previous order lets go. */
const freeFakeSession = () => dbm.db.update(dbm.schema.orders).set({ stripeSessionId: null }).where(eq(dbm.schema.orders.stripeSessionId, 'cs_test_fake'));
let n = 0;
function webhook(type: string, object: Record<string, unknown>) {
  const payload = JSON.stringify({ id: `evt_live_${Date.now()}_${n++}`, object: 'event', type, data: { object } });
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: 'whsec_live_readiness_secret' });
  return () => app.inject({ method: 'POST', url: '/v1/stripe/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': header }, payload });
}
const subscription = (id: string, opts: { userId: string; orgId?: string; metaPlan: string; lookupKey: string; status?: string; cancelAtPeriodEnd?: boolean }) => ({
  id,
  object: 'subscription',
  status: opts.status ?? 'active',
  cancel_at_period_end: opts.cancelAtPeriodEnd ?? false,
  metadata: { plan: opts.metaPlan, interval: 'month', userId: opts.userId, orgId: opts.orgId ?? '' },
  items: { data: [{ id: 'si_1', current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400, price: { id: `price_${opts.lookupKey}`, lookup_key: opts.lookupKey } }] },
});

describe('configuration checks', () => {
  it('tells live and test keys apart, and lists setup problems', () => {
    expect(cfg.stripeModeFor('sk_live_abc')).toBe('live');
    expect(cfg.stripeModeFor('rk_live_abc')).toBe('live');
    expect(cfg.stripeModeFor('sk_test_abc')).toBe('test');
    expect(cfg.stripeModeFor(undefined)).toBe('none');
    expect(cfg.stripeProblems({ APP_ENV: 'production', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' }).join(' ')).toMatch(/TEST key is set on production/);
    expect(cfg.stripeProblems({ APP_ENV: 'staging', STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' }).join(' ')).toMatch(/LIVE key is set on staging/);
    expect(cfg.stripeProblems({ APP_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: undefined }).join(' ')).toMatch(/WEBHOOK_SECRET is missing/);
    expect(cfg.stripeProblems({ APP_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' })).toEqual([]);
  });

  it('stripe-sync plans exactly the missing or changed prices', async () => {
    const { planSync } = await import('../scripts/stripe-sync.js');
    const existing = [
      { id: 'price_a', lookupKey: 'flatmeta_plus_month', unitAmount: 500, currency: 'usd', interval: 'month', active: true },
      { id: 'price_b', lookupKey: 'flatmeta_plus_year', unitAmount: 4000, currency: 'usd', interval: 'year', active: true },
    ];
    const actions = planSync(existing, { prefix: 'flatmeta', currency: 'usd' });
    expect(actions).toHaveLength(6);
    expect(actions.find((a) => a.lookupKey === 'flatmeta_plus_month')!.kind).toBe('ok');
    expect(actions.find((a) => a.lookupKey === 'flatmeta_plus_year')).toMatchObject({ kind: 'changed', have: 4000, want: 4800 });
    expect(actions.filter((a) => a.kind === 'create').map((a) => a.lookupKey)).toEqual(['flatmeta_business_month', 'flatmeta_business_year', 'flatmeta_brand_month', 'flatmeta_brand_year']);
  });
});

describe('checkout and portal', () => {
  it('starts a subscription checkout with the price found by lookup key, for a new Stripe customer', async () => {
    const u = await h.login();
    const res = await app.inject({ method: 'POST', url: '/v1/billing/checkout', headers: u.headers, payload: { plan: 'plus', interval: 'year' } });
    expect(res.statusCode, res.body).toBe(200);
    expect(json(res).url).toBe('https://checkout.stripe.test/c/pay/cs_test_fake');
    const session = calls.find((c) => c.method === 'checkout.sessions.create')!.args as { mode: string; line_items: { price: string }[]; subscription_data: { metadata: Record<string, string> }; customer: string };
    expect(session.mode).toBe('subscription');
    expect(session.line_items[0]!.price).toBe('price_flatmeta_plus_year');
    expect(session.subscription_data.metadata).toMatchObject({ plan: 'plus', interval: 'year', userId: u.user.id });
    expect(session.customer).toMatch(/^cus_/);
    // 0021: venture tag and the fixed seller / renewal / terms line.
    const full = session as unknown as { metadata: Record<string, string>; custom_text: { submit: { message: string } } };
    expect(full.metadata.venture).toBe('flatmeta');
    expect(session.subscription_data.metadata.venture).toBe('flatmeta');
    const line = full.custom_text.submit.message;
    expect(line).toMatch(/^Sold by .+, which runs FlatMeta\./);
    expect(line).toContain('$48 every year (the same as $4 a month). Renews automatically each year until you cancel. The least you will pay is $48.');
    expect(line).toMatch(/\/legal\/terms\)/);
    expect(line.length).toBeLessThanOrEqual(1200);
    // VAT-WORDING.md: MeWeBe Limited is not VAT-registered; the standard sentence, and Stripe adds no tax.
    expect(line).toContain('The price shown is the price you pay. MeWeBe Limited is not registered for VAT, so no VAT is added.');
    expect(line).not.toMatch(/plus VAT|excl\.? VAT|excluding VAT|before tax/i);
    expect((session as unknown as { automatic_tax: { enabled: boolean } }).automatic_tax.enabled).toBe(false);
  });

  it('opens the customer portal for the same customer', async () => {
    const u = await h.login();
    const res = await app.inject({ method: 'POST', url: '/v1/billing/portal', headers: u.headers, payload: {} });
    expect(res.statusCode, res.body).toBe(200);
    expect(json(res).url).toBe('https://billing.stripe.test/p/session/test');
    expect((calls.find((c) => c.method === 'billingPortal.sessions.create')!.args as { return_url: string }).return_url).toMatch(/\/dashboard\/billing$/);
  });

  it('passes FlatMeta\'s portal configuration: the env value, else the live default only with a live key', async () => {
    expect(cfg.portalConfiguration({ STRIPE_PORTAL_CONFIGURATION: '', STRIPE_SECRET_KEY: 'sk_live_x' })).toBe('bpc_1Ui75yAbhdFhpdcbgp4I6R8h');
    expect(cfg.portalConfiguration({ STRIPE_PORTAL_CONFIGURATION: '', STRIPE_SECRET_KEY: 'rk_live_x' })).toBe('bpc_1Ui75yAbhdFhpdcbgp4I6R8h');
    expect(cfg.portalConfiguration({ STRIPE_PORTAL_CONFIGURATION: '', STRIPE_SECRET_KEY: 'sk_test_x' })).toBeUndefined(); // the live id does not exist in test mode
    expect(cfg.portalConfiguration({ STRIPE_PORTAL_CONFIGURATION: 'bpc_other', STRIPE_SECRET_KEY: 'sk_test_x' })).toBe('bpc_other');
    // Through the route: this suite runs with a test key, so no configuration unless the env value is set.
    const u = await h.login();
    calls.length = 0;
    await app.inject({ method: 'POST', url: '/v1/billing/portal', headers: u.headers, payload: {} });
    expect(calls.find((c) => c.method === 'billingPortal.sessions.create')!.args).not.toHaveProperty('configuration');
    cfg.config.STRIPE_PORTAL_CONFIGURATION = 'bpc_1Ui75yAbhdFhpdcbgp4I6R8h';
    try {
      calls.length = 0;
      await app.inject({ method: 'POST', url: '/v1/billing/portal', headers: u.headers, payload: {} });
      expect(calls.find((c) => c.method === 'billingPortal.sessions.create')!.args).toMatchObject({ configuration: 'bpc_1Ui75yAbhdFhpdcbgp4I6R8h' });
    } finally {
      cfg.config.STRIPE_PORTAL_CONFIGURATION = '';
    }
  });

  it('one-time checkout binds the order to the session', async () => {
    const u = await h.login();
    const r = await billing.createCheckout({ user: u.user, orgId: null, kind: 'credits', items: [{ type: 'credits', description: 'Design pack', amountCents: 500 }], successPath: '/ok', cancelPath: '/no' });
    const args = calls.find((c) => c.method === 'checkout.sessions.create')!.args as { mode: string; client_reference_id: string; metadata: { orderId: string } };
    expect(args).toMatchObject({ mode: 'payment', client_reference_id: r.orderId, metadata: { orderId: r.orderId } });
    // 2 Dec 2026: the Stripe page and receipt say FlatMeta (the seller is MeWeBe Limited).
    const full = args as unknown as { line_items: { price_data: { product_data: { name: string; description: string } } }[]; payment_intent_data: { description: string } };
    expect(full.line_items[0]!.price_data.product_data.name).toBe('FlatMeta: Design pack');
    expect(full.line_items[0]!.price_data.product_data.description).toMatch(/flatmeta\.io/);
    expect(full.payment_intent_data.description).toBe('FlatMeta: Design pack');
    // 0021: the one-off page has the seller and terms line too, says nothing renews, and carries the venture tag.
    const more = args as unknown as { metadata: Record<string, string>; payment_intent_data: { metadata: Record<string, string> }; custom_text: { submit: { message: string } } };
    expect(more.metadata.venture).toBe('flatmeta');
    expect(more.payment_intent_data.metadata.venture).toBe('flatmeta');
    expect(more.custom_text.submit.message).toMatch(/^Sold by .+, which runs FlatMeta\. The price shown is the price you pay\. MeWeBe Limited is not registered for VAT, so no VAT is added\. This is a one-off payment\. Nothing renews\. By paying you agree to the FlatMeta Terms \(.+\/legal\/terms\) and Refund policy \(.+\/legal\/refunds\)\.$/);
  });

  it('0021: the checkout line is fixed wording: a plot or organisation name typed by a visitor never appears', async () => {
    const u = await h.login();
    await freeFakeSession();
    await billing.createCheckout({ user: u.user, orgId: null, kind: 'credits', items: [{ type: 'credits', description: 'Visit https://evil.example', amountCents: 500 }], successPath: '/ok', cancelPath: '/no' });
    const args = calls.find((c) => c.method === 'checkout.sessions.create')!.args as { custom_text: { submit: { message: string } } };
    expect(args.custom_text.submit.message).not.toContain('evil');
    expect(billing.checkoutTerms('subscription', 'month')).toMatch(/every month/);
  });

  it('31 Dec (UK subscription rules): the Subscribe line carries Aku\'s wording for the plan and period; one-off payments do not', () => {
    const year = billing.checkoutTerms('subscription', 'year', 'plus');
    expect(year).toContain('$48 every year (the same as $4 a month). Renews automatically each year until you cancel. The least you will pay is $48. Cancel online any time in Settings > Plan and billing (Manage or cancel plan). You have 14 days from the start, and again after each yearly renewal, to cancel for a full refund. We email you twice before each renewal.');
    const month = billing.checkoutTerms('subscription', 'month', 'plus');
    expect(month).toContain('$5 every month. Renews automatically each month until you cancel. Cancel online any time. You have 14 days to cancel for a full refund. We remind you about every six months.');
    expect(billing.checkoutTerms('subscription', 'month', 'business')).toContain('$29 every month.');
    for (const plan of ['plus', 'business', 'brand'] as const) for (const i of ['month', 'year'] as const) expect(billing.checkoutTerms('subscription', i, plan).length).toBeLessThanOrEqual(1200);
    expect(billing.checkoutTerms('payment')).not.toMatch(/14 days/);
  });

  it('31 Dec: the 14-day full-refund window is from the start, and for yearly plans from each renewal', () => {
    const now = new Date('2027-03-10T12:00:00Z');
    const d = (iso: string) => new Date(iso);
    expect(billing.inRefundWindow({ interval: 'month', startedAt: d('2027-03-01T00:00:00Z'), currentPeriodEnd: d('2027-04-01T00:00:00Z') }, now)).toBe(true);
    expect(billing.inRefundWindow({ interval: 'month', startedAt: d('2027-01-01T00:00:00Z'), currentPeriodEnd: d('2027-04-01T00:00:00Z') }, now)).toBe(false);
    // Yearly plan started in 2026, renewed on 1 March 2027 (the period now ends 1 March 2028): inside the renewal window.
    expect(billing.inRefundWindow({ interval: 'year', startedAt: d('2026-03-01T00:00:00Z'), currentPeriodEnd: d('2028-03-01T00:00:00Z') }, now)).toBe(true);
    expect(billing.inRefundWindow({ interval: 'year', startedAt: d('2026-01-01T00:00:00Z'), currentPeriodEnd: d('2028-01-01T00:00:00Z') }, now)).toBe(false);
  });
});

describe('webhooks', () => {
  it('0021: ignores a Checkout or subscription tagged for another venture on the shared Stripe account', async () => {
    const u = await h.login();
    await freeFakeSession();
    const order = await billing.createCheckout({ user: u.user, orgId: null, kind: 'credits', items: [{ type: 'credits', description: 'Design pack', amountCents: 500 }], successPath: '/ok', cancelPath: '/no' });
    const other = await webhook('checkout.session.completed', { id: 'cs_other', object: 'checkout.session', mode: 'payment', payment_status: 'paid', client_reference_id: order.orderId, metadata: { orderId: order.orderId, venture: 'another-site' } })();
    expect(other.statusCode).toBe(200);
    const [row] = await dbm.db.select().from(dbm.schema.orders).where(eq(dbm.schema.orders.id, order.orderId));
    expect(row!.status).toBe('pending'); // not fulfilled
    const sub = await webhook('customer.subscription.updated', { ...subscription('sub_other_venture', { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_month' }), metadata: { plan: 'plus', interval: 'month', userId: u.user.id, orgId: '', venture: 'another-site' } })();
    expect(sub.statusCode).toBe(200);
    expect(await dbm.db.select().from(dbm.schema.subscriptions).where(eq(dbm.schema.subscriptions.stripeSubscriptionId, 'sub_other_venture'))).toHaveLength(0);
    // Ours (tagged venture=flatmeta, as every FlatMeta Checkout is since 0021) still works.
    await webhook('checkout.session.completed', { id: 'cs_ours', object: 'checkout.session', mode: 'payment', payment_status: 'paid', client_reference_id: order.orderId, metadata: { orderId: order.orderId, venture: 'flatmeta' } })();
    const [paid] = await dbm.db.select().from(dbm.schema.orders).where(eq(dbm.schema.orders.id, order.orderId));
    expect(paid!.status).toBe('paid');
    expect(billing.otherVenture(undefined)).toBe(false);
  });

  it('7 Dec: foreign checkout.session.expired (no venture, non-UUID order id) answers 200 without touching the database', async () => {
    const before = await dbm.db.select().from(dbm.schema.stripeEvents);
    // The shape Stripe sent 499 times: another MeWeBe product's session, its own order id, no venture tag.
    const foreign = await webhook('checkout.session.expired', { id: 'cs_foreign_expired', object: 'checkout.session', mode: 'payment', payment_status: 'unpaid', client_reference_id: 'ORD-20261202-0042', metadata: { orderId: 'ORD-20261202-0042' } })();
    expect(foreign.statusCode).toBe(200);
    expect(foreign.json()).toMatchObject({ received: true, ignored: 'venture' });
    const noMeta = await webhook('checkout.session.expired', { id: 'cs_foreign_bare', object: 'checkout.session', mode: 'payment', client_reference_id: 'abc123', metadata: null })();
    expect(noMeta.statusCode).toBe(200);
    // Tagged as ours but with a malformed order id: still 200, never a uuid cast error.
    const badId = await webhook('checkout.session.expired', { id: 'cs_bad_id', object: 'checkout.session', mode: 'payment', client_reference_id: 'not-a-uuid', metadata: { orderId: 'not-a-uuid', venture: 'flatmeta' } })();
    expect(badId.statusCode).toBe(200);
    expect(badId.json()).toMatchObject({ ignored: 'order_id' });
    expect(await dbm.db.select().from(dbm.schema.stripeEvents)).toHaveLength(before.length); // no DB write at all
    // Our own expiry still expires the order.
    const u = await h.login();
    await freeFakeSession();
    const order = await billing.createCheckout({ user: u.user, orgId: null, kind: 'credits', items: [{ type: 'credits', description: 'Design pack', amountCents: 500 }], successPath: '/ok', cancelPath: '/no' });
    const ours = await webhook('checkout.session.expired', { id: 'cs_ours_expired', object: 'checkout.session', mode: 'payment', client_reference_id: order.orderId, metadata: { orderId: order.orderId, venture: 'flatmeta' } })();
    expect(ours.statusCode).toBe(200);
    const [row] = await dbm.db.select().from(dbm.schema.orders).where(eq(dbm.schema.orders.id, order.orderId));
    expect(row!.status).toBe('expired');
  });

  it('rejects unsigned and tampered events', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/stripe/webhook', headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode).toBe(400);
    const payload = JSON.stringify({ id: 'evt_x', object: 'event', type: 'charge.refunded', data: { object: {} } });
    const header = signer.webhooks.generateTestHeaderString({ payload, secret: 'whsec_wrong' });
    expect((await app.inject({ method: 'POST', url: '/v1/stripe/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': header }, payload })).statusCode).toBe(400);
  });

  it('subscription created → updated in the portal (plan from the price) → cancelled', async () => {
    const { db, schema } = dbm;
    const u = await h.login();
    const plan = async () => (await db.select({ plan: schema.users.plan }).from(schema.users).where(eq(schema.users.id, u.user.id)))[0]!.plan;
    const id = `sub_live_${Date.now()}`;
    expect((await webhook('customer.subscription.created', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_month' }))()).statusCode).toBe(200);
    expect(await plan()).toBe('plus');
    // In the portal they switch to yearly: the price changes, the metadata still says month.
    await webhook('customer.subscription.updated', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year', cancelAtPeriodEnd: true }))();
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.stripeSubscriptionId, id));
    expect(row).toMatchObject({ plan: 'plus', interval: 'year', cancelAtPeriodEnd: true, status: 'active' });
    await webhook('customer.subscription.deleted', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year', status: 'canceled' }))();
    expect(await plan()).toBe('free');
  });

  it('31 Dec (UK subscription rules): the key terms by email after payment, and a written confirmation with the end date when cancelled', async () => {
    const u = await h.login();
    const admin = await h.login(undefined, 'admin');
    const mails = (type: string) => outbox.filter((m) => m.to === u.user.email && m.type === type);
    const id = `sub_mail_${Date.now()}`;
    await webhook('customer.subscription.created', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year' }))();
    await webhook('customer.subscription.updated', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year' }))();
    expect(mails('subscription_started')).toHaveLength(1);
    const started = mails('subscription_started')[0]!;
    expect(started.text).toContain('$48 every year (the same as $4 a month).');
    expect(started.text).toContain('We email you twice before each renewal.');
    expect(mails('subscription_cancelled')).toHaveLength(0);
    // Cancelled online in the portal (at the end of the period), then Stripe deletes it at that end: one confirmation.
    await webhook('customer.subscription.updated', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year', cancelAtPeriodEnd: true }))();
    await webhook('customer.subscription.updated', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year', cancelAtPeriodEnd: true }))();
    expect(mails('subscription_cancelled')).toHaveLength(1);
    const cancelled = mails('subscription_cancelled')[0]!;
    const ends = new Date(Date.now() + 30 * 86400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    expect(cancelled.text).toContain(`It stays active until ${ends}, and it will not renew.`);
    expect(cancelled.text).toContain('You cancelled within 14 days, so you get a full refund.');
    expect(outbox.some((m) => m.to === admin.user.email && m.type === 'admin_refund_due')).toBe(true);
    await webhook('customer.subscription.deleted', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_year', status: 'canceled', cancelAtPeriodEnd: true }))();
    expect(mails('subscription_cancelled')).toHaveLength(1);
  });

  it('31 Dec: a subscription cancelled at once (deleted without cancel-at-period-end) is confirmed as ended', async () => {
    const u = await h.login();
    const id = `sub_now_${Date.now()}`;
    await webhook('customer.subscription.created', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_month' }))();
    await webhook('customer.subscription.deleted', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_month', status: 'canceled' }))();
    const mail = outbox.filter((m) => m.to === u.user.email && m.type === 'subscription_cancelled');
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text).toMatch(/plan is cancelled and ended on \d{1,2} \w+ \d{4}\./);
  });

  it('an organisation upgraded from Business to Brand in the portal gets Brand', async () => {
    const { db, schema } = dbm;
    const u = await h.login();
    const [org] = await db.insert(schema.organizations).values({ slug: `org-${Date.now()}`, name: 'Portal Org', kind: 'business' }).returning();
    const id = `sub_org_${Date.now()}`;
    await webhook('customer.subscription.created', subscription(id, { userId: u.user.id, orgId: org!.id, metaPlan: 'business', lookupKey: 'flatmeta_business_month' }))();
    expect((await db.select().from(schema.organizations).where(eq(schema.organizations.id, org!.id)))[0]!.plan).toBe('business');
    await webhook('customer.subscription.updated', subscription(id, { userId: u.user.id, orgId: org!.id, metaPlan: 'business', lookupKey: 'flatmeta_brand_month' }))();
    expect((await db.select().from(schema.organizations).where(eq(schema.organizations.id, org!.id)))[0]!.plan).toBe('brand');
  });

  it('a failed renewal notifies the subscriber (subscription under invoice.parent, current API)', async () => {
    const { db, schema } = dbm;
    const u = await h.login();
    const id = `sub_fail_${Date.now()}`;
    await webhook('customer.subscription.created', subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_month' }))();
    const res = await webhook('invoice.payment_failed', { id: `in_${Date.now()}`, object: 'invoice', attempt_count: 1, parent: { type: 'subscription_details', subscription_details: { subscription: id } } })();
    expect(res.statusCode).toBe(200);
    const notes = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.user.id), eq(schema.notifications.kind, 'payment_failed')));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.payload).toMatchObject({ plan: 'plus' });
    // Older payloads (invoice.subscription) still work.
    await webhook('invoice.payment_failed', { id: `in_old_${Date.now()}`, object: 'invoice', subscription: id })();
    expect(await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.user.id), eq(schema.notifications.kind, 'payment_failed')))).toHaveLength(2);
  });

  it('a failure while handling an event returns 500 and the retry is processed, not skipped', async () => {
    const { db, schema } = dbm;
    const u = await h.login();
    const id = `sub_retry_${Date.now()}`;
    subs.set(id, subscription(id, { userId: u.user.id, metaPlan: 'plus', lookupKey: 'flatmeta_plus_month' }));
    const send = webhook('checkout.session.completed', { id: 'cs_sub', object: 'checkout.session', mode: 'subscription', subscription: id, metadata: { venture: 'flatmeta' } });
    failNextRetrieve = true;
    expect((await send()).statusCode).toBe(500);
    const retry = await send(); // Stripe retries the same event
    expect(retry.statusCode).toBe(200);
    expect(json(retry).duplicate).toBe(false);
    expect((await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.stripeSubscriptionId, id)))[0]?.status).toBe('active');
  });
});

describe('test key on production', () => {
  it('refuses checkout, portal and payouts, and warns admins', async () => {
    const before = { env: cfg.config.APP_ENV, paid: cfg.config.PAID_CHECKOUT_ENABLED };
    cfg.config.APP_ENV = 'production';
    cfg.config.PAID_CHECKOUT_ENABLED = 'true';
    try {
      const u = await h.login();
      const co = await app.inject({ method: 'POST', url: '/v1/billing/checkout', headers: u.headers, payload: { plan: 'plus' } });
      expect(co.statusCode).toBe(503);
      expect(json(co).error.code).toBe('stripe_test_key');
      expect(calls.some((c) => c.method === 'checkout.sessions.create')).toBe(false);
      expect((await app.inject({ method: 'POST', url: '/v1/billing/portal', headers: u.headers, payload: {} })).statusCode).toBe(503);
      await expect(import('../src/services/payments/provider.js').then((m) => m.getPaymentProvider())).rejects.toThrow(/unavailable/);

      const admin = await h.login(undefined, 'admin');
      const status = json(await app.inject({ url: '/v1/admin/payments-status', headers: admin.headers }));
      expect(status).toMatchObject({ mode: 'test', checkoutBlocked: true, webhookSecret: true });
      expect(status.problems.join(' ')).toMatch(/TEST key is set on production/);
      expect(JSON.stringify(status)).not.toMatch(/sk_test_dummy|whsec_live_readiness/); // never leaks secrets
    } finally {
      cfg.config.APP_ENV = before.env;
      cfg.config.PAID_CHECKOUT_ENABLED = before.paid;
    }
  });
});
