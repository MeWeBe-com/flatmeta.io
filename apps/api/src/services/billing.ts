import { and, eq, inArray, sql } from 'drizzle-orm';
import type Stripe from 'stripe';
import { capturePaypalOrder, createPaypalOrder, paypalEnabled } from './paypal.js';
import { isTestPurchase, recordTestPurchase } from './test-checkout.js';
import { config, paidCheckout, portalConfiguration, publicSiteUrl, stripeAccountName, paymentsMock, stripeTestKeyOnProduction } from '../config.js';
import { db, schema } from '../db/client.js';
import type { Order, OrderItem, User } from '../db/schema.js';
import { HttpError, badRequest, comingSoon } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { emailAdmins, emailUser, quietly, templates } from '../email/index.js';
import { key, redis } from '../lib/redis.js';
import { SUBSCRIPTION_PRICES, UPGRADES, type UpgradeKind } from '../lib/pricing.js';
import { subscriptionTerms } from '@flatmeta/shared';
import { notify, publishActivity } from '../game/activity.js';
import { recordAction, unlock } from '../game/engine.js';
import { activatePlot, afterClaim, createPlot, ensureCover, releasePlot } from './plots.js';

let stripeClient: Stripe | null = null;
/** Tests only: replace the Stripe client with a fake (pass null to go back to the real one). */
export function setStripeClientForTests(c: Partial<Stripe> | null) {
  if (config.NODE_ENV !== 'test') throw new Error('setStripeClientForTests is for tests only');
  stripeClient = c as Stripe | null;
}
export async function stripe(): Promise<Stripe> {
  if (!config.STRIPE_SECRET_KEY) throw new HttpError(503, 'payments_unavailable', 'Payments are not configured yet');
  if (!stripeClient) {
    const { default: StripeCtor } = await import('stripe');
    stripeClient = new StripeCtor(config.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

const web = (p: string) => `${config.APP_URL.replace(/\/$/, '')}${p}`;
const withParams = (p: string, params: Record<string, string>) => `${p}${p.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`;

async function customerFor(user: User, orgId: string | null): Promise<string | undefined> {
  if (!config.STRIPE_SECRET_KEY) return undefined;
  const s = await stripe();
  if (orgId) {
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId));
    if (org?.stripeCustomerId) return org.stripeCustomerId;
    const c = await s.customers.create({ email: user.email, name: org?.name, metadata: { orgId } });
    await db.update(schema.organizations).set({ stripeCustomerId: c.id }).where(eq(schema.organizations.id, orgId));
    return c.id;
  }
  if (user.stripeCustomerId) return user.stripeCustomerId;
  const c = await s.customers.create({ email: user.email, name: user.displayName, metadata: { userId: user.id } });
  await db.update(schema.users).set({ stripeCustomerId: c.id }).where(eq(schema.users.id, user.id));
  return c.id;
}

export interface CheckoutInput {
  user: User;
  orgId: string | null;
  kind: 'land' | 'upgrade' | 'landmark' | 'credits' | 'listing';
  plotId?: string | null;
  listingId?: string | null;
  listingVersion?: number | null;
  items: OrderItem[];
  successPath: string;
  cancelPath: string;
}

/** One gate for every way of paying. */
export function requirePaidCheckout() {
  if (!paidCheckout()) throw comingSoon();
  requireLiveKeyOnProduction();
}

/** A test key on production would take "payments" that never charge anyone: refuse instead. */
export function requireLiveKeyOnProduction() {
  if (stripeTestKeyOnProduction()) {
    logger.error('Checkout refused: a Stripe test key is configured on production');
    throw new HttpError(503, 'stripe_test_key', 'Payments are temporarily unavailable. Please try again later.');
  }
}

/** Creates an order and a one-time Stripe Checkout Session (or the dev mock). */
export async function createCheckout(input: CheckoutInput): Promise<{ url: string; orderId: string }> {
  requirePaidCheckout();
  const amountCents = input.items.reduce((s, i) => s + i.amountCents * (i.quantity ?? 1), 0);
  if (amountCents < 50) throw badRequest('Amount too small for a card payment');
  const [order] = await db
    .insert(schema.orders)
    .values({ userId: input.user.id, orgId: input.orgId, kind: input.kind, amountCents, currency: config.CURRENCY, items: input.items, plotId: input.plotId ?? null, listingId: input.listingId ?? null, listingVersion: input.listingVersion ?? null, successPath: input.successPath, cancelPath: input.cancelPath })
    .returning();
  const orderId = order!.id;

  if (paymentsMock()) {
    const sessionId = `mock_${orderId}`;
    await db.update(schema.orders).set({ stripeSessionId: sessionId }).where(eq(schema.orders.id, orderId));
    return { url: web(`/checkout/mock?session=${sessionId}&next=${encodeURIComponent(input.successPath)}&cancel=${encodeURIComponent(input.cancelPath)}`), orderId };
  }

  // GL4: with PayPal set up, the buyer chooses on our /pay page (card through Stripe, or PayPal); else straight to Stripe.
  if (paypalEnabled()) return { url: web(`/pay/${orderId}`), orderId };
  return { url: await stripeSessionForOrder(order!, input.user), orderId };
}

/** 0021: this site's tag in a shared Stripe account (metadata.venture on every Checkout, its payment and subscription). */
export const stripeVenture = () => config.STRIPE_VENTURE || config.APP_NAME.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A Stripe object tagged for ANOTHER venture on the shared account. Untagged (older) objects are still ours. */
export function otherVenture(meta: Record<string, string> | null | undefined): boolean {
  const v = meta?.venture;
  return !!v && v !== stripeVenture();
}

/**
 * 0021: the line under the Pay / Subscribe button on BOTH Checkout pages: who sells, whether it renews, and the terms.
 * Fixed wording from config only; never anything a visitor typed (plot names, organisation names).
 */
export function checkoutTerms(mode: 'payment' | 'subscription', interval?: Interval, plan: PlanName = 'plus'): string {
  const site = publicSiteUrl();
  const seller = `Sold by ${config.COMPANY_NAME} (${config.COMPANY_COUNTRY}), which runs ${config.APP_NAME}.`;
  // UK subscription rules (31 Dec 2026, Aku's wording): the plan's key terms, the same words as /pricing, the Upgrade
  // to Plus dialog and the email after payment (packages/shared/src/subscription.ts).
  const renewal =
    mode === 'subscription'
      ? subscriptionTerms(interval === 'year' ? 'year' : 'month', SUBSCRIPTION_PRICES[plan][interval === 'year' ? 'year' : 'month'])
      : 'This is a one-off payment. Nothing renews.';
  // VAT-WORDING.md (7 Dec 2026): the standard sentence while MeWeBe Limited is not VAT-registered.
  const vat = 'The price shown is the price you pay. MeWeBe Limited is not registered for VAT, so no VAT is added.';
  return `${seller} ${vat} ${renewal} By paying you agree to the ${config.APP_NAME} Terms (${site}/legal/terms) and Refund policy (${site}/legal/refunds).`;
}

/** The Stripe Checkout Session for a pending one-time order (from createCheckout, or the /pay chooser). */
export async function stripeSessionForOrder(order: Order, user: User): Promise<string> {
  const orderId = order.id;
  const input = { kind: order.kind as CheckoutInput['kind'], items: order.items, orgId: order.orgId, successPath: order.successPath ?? '/dashboard/billing', cancelPath: order.cancelPath ?? '/dashboard/billing' };
  const s = await stripe();
  const session = await s.checkout.sessions.create({
    mode: 'payment',
    customer: await customerFor(user, input.orgId),
    client_reference_id: orderId,
    custom_text: { submit: { message: checkoutTerms('payment') } },
    metadata: { orderId, kind: input.kind, venture: stripeVenture() },
    payment_intent_data: { metadata: { orderId, kind: input.kind, venture: stripeVenture() }, description: `${config.APP_NAME}: ${input.items.map((i) => i.description).join(', ')}`.slice(0, 200) },
    line_items: input.items.map((i) => ({
      quantity: i.quantity ?? 1,
      // Stripe shows only the account name (MeWeBe Limited): the product name carries the brand so the payment page and
      // the receipt say this is a FlatMeta purchase ("FlatMeta: 9 squares of Ocean land · My plot").
      price_data: {
        currency: config.CURRENCY,
        unit_amount: i.amountCents,
        product_data: {
          name: `${config.APP_NAME}: ${i.description}`.slice(0, 120),
          description: `One-off purchase on ${config.PRODUCTION_DOMAIN} (${config.APP_NAME}, run by MeWeBe Limited).`,
        },
      },
    })),
    automatic_tax: { enabled: config.STRIPE_AUTOMATIC_TAX },
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60 + 60,
    success_url: web(withParams(input.successPath, { checkout: 'success', order: orderId })),
    cancel_url: web(withParams(input.cancelPath, { checkout: 'cancelled', order: orderId })),
  });
  await db.update(schema.orders).set({ stripeSessionId: session.id, provider: 'stripe' }).where(eq(schema.orders.id, orderId));
  return session.url!;
}

/** GL4: PayPal approval link for a pending one-time order. The amount comes from the order row, never the browser. */
export async function paypalApprovalForOrder(order: Order): Promise<string> {
  const description = order.items.map((i) => i.description).join(', ') || `${config.APP_NAME} order`;
  const { paypalOrderId, approveUrl } = await createPaypalOrder({
    orderId: order.id,
    amountCents: order.amountCents,
    currency: order.currency,
    description,
    returnUrl: `${config.API_URL}/v1/paypal/return?order=${order.id}`,
    cancelUrl: `${config.API_URL}/v1/paypal/cancel?order=${order.id}`,
  });
  await db.update(schema.orders).set({ paypalOrderId, provider: 'paypal', updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
  return approveUrl;
}

/** GL4: back from PayPal: capture, then fulfil exactly once (the same fulfilment as a Stripe payment). */
export async function capturePaypalReturn(orderId: string, paypalToken: string): Promise<{ ok: boolean; order: Order | null }> {
  const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!order || order.paypalOrderId !== paypalToken) return { ok: false, order: order ?? null };
  if (order.status === 'paid') return { ok: true, order }; // a reload of the return page
  if (order.status !== 'pending') return { ok: false, order };
  const captureId = await capturePaypalOrder(paypalToken, { orderId: order.id, amountCents: order.amountCents, currency: order.currency });
  if (!captureId) return { ok: false, order };
  await db.update(schema.orders).set({ paypalCaptureId: captureId, updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
  const done = await fulfilOrder(order.id, null);
  return { ok: !!done, order: done ?? order };
}

export type PlanName = 'plus' | 'business' | 'brand';
const PLANS: PlanName[] = ['plus', 'business', 'brand'];
const INTERVALS: Interval[] = ['month', 'year'];

/** The lookup key scripts/stripe-sync.ts gives each subscription price, e.g. flatmeta_plus_month. */
export const lookupKeyFor = (plan: PlanName, interval: Interval) => `${config.STRIPE_LOOKUP_PREFIX}_${plan}_${interval}`;
export type Interval = 'month' | 'year';

/** Price ID from env (STRIPE_PRICE_<PLAN>_<INTERVAL>), if set. */
export function priceIdFor(plan: PlanName, interval: Interval): string | undefined {
  const map: Record<string, string | undefined> = {
    'plus:month': config.STRIPE_PRICE_PLUS_MONTH,
    'plus:year': config.STRIPE_PRICE_PLUS_YEAR,
    'business:month': config.STRIPE_PRICE_BUSINESS_MONTH,
    'business:year': config.STRIPE_PRICE_BUSINESS_YEAR,
    'brand:month': config.STRIPE_PRICE_BRAND_MONTH,
    'brand:year': config.STRIPE_PRICE_BRAND_YEAR,
  };
  return map[`${plan}:${interval}`];
}

const lookupCache = new Map<string, { id: string | null; at: number }>();
/** The price to sell: env first, else the active price with our lookup key (cached 10 minutes). */
export async function resolvePrice(plan: PlanName, interval: Interval): Promise<string | undefined> {
  const fromEnv = priceIdFor(plan, interval);
  if (fromEnv) return fromEnv;
  const key = lookupKeyFor(plan, interval);
  const hit = lookupCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.id ?? undefined;
  const res = await (await stripe()).prices.list({ lookup_keys: [key], active: true, limit: 1 });
  const id = res.data[0]?.id ?? null;
  lookupCache.set(key, { id, at: Date.now() });
  return id ?? undefined;
}

/**
 * Which plan a Stripe price stands for: our env price IDs, else its lookup key. Plan changes made in the
 * customer portal switch the price but keep the subscription's metadata, so the price is the truth.
 */
export function planFromPrice(price: { id?: string; lookup_key?: string | null } | null | undefined): { plan: PlanName; interval: Interval } | null {
  if (!price) return null;
  for (const plan of PLANS) for (const interval of INTERVALS) if (price.id && priceIdFor(plan, interval) === price.id) return { plan, interval };
  const m = price.lookup_key?.match(new RegExp(`^${config.STRIPE_LOOKUP_PREFIX}_(plus|business|brand)_(month|year)$`));
  return m ? { plan: m[1] as PlanName, interval: m[2] as Interval } : null;
}

export async function createSubscriptionCheckout(user: User, plan: PlanName, interval: Interval, orgId: string | null, opts: { returnPath?: string; source?: string } = {}): Promise<{ url: string }> {
  requirePaidCheckout();
  if (plan !== 'plus' && !orgId) throw badRequest('Business and Brand plans belong to an organisation. Create one first.');
  if (plan === 'plus' && orgId) throw badRequest('Plus is a personal plan');
  // G13: an upgrade started from a paywall returns to where the person was, with the feature unlocked.
  const back = opts.returnPath && isSafeReturnPath(opts.returnPath) ? opts.returnPath : null;
  const successPath = back ? `${back}${back.includes('?') ? '&' : '?'}upgraded=${plan}` : orgId ? `/dashboard/orgs?checkout=success` : `/dashboard/billing?checkout=success`;
  const cancelPath = back ?? '/pricing?checkout=cancelled';
  if (paymentsMock()) {
    const id = `mocksub_${plan}_${interval}_${orgId ?? user.id}`;
    return { url: web(`/checkout/mock?subscription=${encodeURIComponent(id)}&next=${encodeURIComponent(successPath)}&cancel=${encodeURIComponent(cancelPath)}`) };
  }
  const price = await resolvePrice(plan, interval);
  if (!price) throw new HttpError(503, 'plan_unavailable', `The ${plan} plan is not configured yet (missing Stripe price).`);
  const meta = { plan, interval, userId: user.id, orgId: orgId ?? '', source: opts.source ?? 'pricing', venture: stripeVenture() };
  const s = await stripe();
  const session = await s.checkout.sessions.create({
    mode: 'subscription',
    customer: await customerFor(user, orgId),
    line_items: [{ price, quantity: 1 }],
    metadata: meta,
    subscription_data: { metadata: meta },
    custom_text: { submit: { message: checkoutTerms('subscription', interval, plan) } },
    allow_promotion_codes: true,
    automatic_tax: { enabled: config.STRIPE_AUTOMATIC_TAX },
    success_url: web(successPath),
    cancel_url: web(cancelPath),
  });
  return { url: session.url! };
}

/** A path on our own site (no scheme, no host, no protocol-relative //, no backslashes). */
export const isSafeReturnPath = (p: string) => /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%+@]*$/.test(p) && p.length <= 200;

export async function portalUrl(user: User, orgId: string | null): Promise<string> {
  if (paymentsMock()) return web(orgId ? '/dashboard/orgs?portal=mock' : '/dashboard/billing?portal=mock');
  requireLiveKeyOnProduction();
  const customer = await customerFor(user, orgId);
  const s = await stripe();
  // FlatMeta's own portal (headline, the site's own terms), not the account default ("Manage your MeWeBe Limited subscription").
  const configuration = portalConfiguration();
  const session = await s.billingPortal.sessions.create({ customer: customer!, return_url: web(orgId ? '/dashboard/orgs' : '/dashboard/billing'), ...(configuration ? { configuration } : {}) });
  return session.url;
}

// ─── Fulfilment (shared by the webhook and the dev mock) ─────────────────────

async function fulfilLand(order: Order) {
  if (!order.plotId) return;
  let plot = await activatePlot(order.plotId);
  if (!plot) {
    const [existing] = await db.select().from(schema.plots).where(eq(schema.plots.id, order.plotId));
    if (existing?.status === 'active') return; // already done
    if (existing?.status === 'released') {
      // The hold expired before payment arrived: try to re-create the same plot.
      try {
        plot = await createPlot({
          rect: { minGx: existing.minGx, minGy: existing.minGy, maxGx: existing.maxGx, maxGy: existing.maxGy },
          title: existing.title,
          kind: 'standard',
          status: 'active',
          ownerUserId: existing.ownerUserId,
          ownerOrgId: existing.ownerOrgId,
          tier: existing.tier as 'S',
          countryCode: existing.countryCode,
          regionSlug: existing.regionSlug,
        });
        await db.update(schema.orders).set({ plotId: plot.id }).where(eq(schema.orders.id, order.id));
      } catch {
        await refundOrder(order, 'Land was taken before payment completed');
        if (order.userId) await notify(order.userId, 'refund', { reason: 'The land was claimed by someone else before your payment completed. You have been refunded in full.' });
        return;
      }
    } else return;
  }
  // Y3.0: a paid first plot had its first square free: that free square is now used.
  if (order.userId && order.items.some((i) => i.type === 'land' && Number((i.meta as { freeCells?: number } | undefined)?.freeCells ?? 0) > 0)) {
    await db.update(schema.users).set({ homesteadUsed: true }).where(eq(schema.users.id, order.userId));
  }
  plot = await ensureCover(plot, order.userId);
  await afterClaim(plot, order.userId);
}

async function fulfilUpgrade(order: Order) {
  for (const item of order.items) {
    const kind = item.meta?.upgrade as UpgradeKind | undefined;
    const plotId = (item.meta?.plotId as string | undefined) ?? order.plotId;
    if (kind === 'credits') {
      if (order.userId) await db.update(schema.users).set({ aiCreditsPaid: sql`${schema.users.aiCreditsPaid} + ${UPGRADES.credits.credits}` }).where(eq(schema.users.id, order.userId));
      continue;
    }
    if (!kind || !plotId) continue;
    const days = UPGRADES[kind].days;
    const col = kind === 'spotlight' ? schema.plots.spotlightUntil : schema.plots.beaconUntil;
    const [p] = await db
      .update(schema.plots)
      .set({ [kind === 'spotlight' ? 'spotlightUntil' : 'beaconUntil']: sql`greatest(coalesce(${col}, now()), now()) + make_interval(days => ${days})` })
      .where(eq(schema.plots.id, plotId))
      .returning();
    if (order.userId) {
      await recordAction(order.userId, 'upgrade', { ref: order.id });
      if (kind === 'spotlight') await unlock(order.userId, 'spotlight');
    }
    if (p) await publishActivity({ kind: kind === 'spotlight' ? 'spotlight' : 'beacon', actorUserId: order.userId, plotId: p.id, countryCode: p.countryCode, lat: p.centerLat, lng: p.centerLng, payload: { title: p.title, slug: p.slug } });
  }
}

/** Marks an order paid and delivers it. Safe to call more than once. */
export async function fulfilOrder(orderId: string, paymentIntent?: string | null): Promise<Order | null> {
  const [order] = await db
    .update(schema.orders)
    .set({ status: 'paid', paidAt: new Date(), stripePaymentIntent: paymentIntent ?? null, updatedAt: new Date() })
    .where(and(eq(schema.orders.id, orderId), inArray(schema.orders.status, ['pending', 'expired'])))
    .returning();
  if (!order) return null;
  try {
    if (order.kind === 'land') await fulfilLand(order);
    else if (order.kind === 'upgrade' || order.kind === 'credits') await fulfilUpgrade(order);
    else if (order.kind === 'listing') {
      const { fulfilListing } = await import('./marketplace.js');
      await fulfilListing(order);
    } else if (order.kind === 'landmark') {
      const { completeLandmarkClaim } = await import('./showcase-claim.js');
      await completeLandmarkClaim(order);
    }
  } catch (err) {
    logger.error({ err, orderId }, 'Order fulfilment failed');
    await db.insert(schema.moderationFlags).values({ targetType: 'order', targetId: order.id, source: 'system', reason: `Fulfilment failed: ${(err as Error).message}`.slice(0, 500) });
  }
  return order;
}

export async function expireOrder(orderId: string) {
  const [order] = await db
    .update(schema.orders)
    .set({ status: 'expired', updatedAt: new Date() })
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.status, 'pending')))
    .returning();
  if (order?.plotId && order.kind === 'land') {
    const [p] = await db.select().from(schema.plots).where(eq(schema.plots.id, order.plotId));
    if (p?.status === 'pending_payment') await releasePlot(p.id);
  }
}

export async function refundOrder(order: Order, reason: string) {
  if (order.stripePaymentIntent && config.STRIPE_SECRET_KEY) {
    await (await stripe()).refunds.create({ payment_intent: order.stripePaymentIntent, metadata: { orderId: order.id, reason } });
  }
  await db.update(schema.orders).set({ status: 'refunded', updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
  if (order.kind === 'land' && order.plotId) {
    const [p] = await db.select().from(schema.plots).where(eq(schema.plots.id, order.plotId));
    if (p && (p.status === 'active' || p.status === 'pending_payment')) await releasePlot(p.id);
  }
}

// ─── Subscriptions ──────────────────────────────────────────────────────────

async function applyPlan(userId: string | null, orgId: string | null) {
  // The effective plan is the best active subscription; fall back to free.
  const subs = await db
    .select()
    .from(schema.subscriptions)
    .where(and(orgId ? eq(schema.subscriptions.orgId, orgId) : eq(schema.subscriptions.userId, userId ?? ''), inArray(schema.subscriptions.status, ['active', 'trialing', 'past_due'])));
  const rank = ['free', 'plus', 'business', 'brand'];
  const best = subs.map((s) => s.plan).sort((a, b) => rank.indexOf(b) - rank.indexOf(a))[0] ?? 'free';
  if (orgId) {
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId));
    // Keep a time-limited grant (e.g. 3 months of Brand with a Landmark) while it lasts.
    const grantActive = org?.planUntil && org.planUntil.getTime() > Date.now();
    if (!grantActive || rank.indexOf(best) >= rank.indexOf(org.plan)) {
      await db.update(schema.organizations).set({ plan: best, updatedAt: new Date() }).where(eq(schema.organizations.id, orgId));
    }
  } else if (userId) {
    await db.update(schema.users).set({ plan: best === 'plus' ? 'plus' : 'free', updatedAt: new Date() }).where(eq(schema.users.id, userId));
  }
}

export async function upsertSubscription(input: {
  stripeSubscriptionId: string;
  plan: PlanName;
  interval: Interval;
  status: string;
  userId: string | null;
  orgId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}) {
  const [before] = await db
    .select({ status: schema.subscriptions.status, cancelAtPeriodEnd: schema.subscriptions.cancelAtPeriodEnd, createdAt: schema.subscriptions.createdAt })
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.stripeSubscriptionId, input.stripeSubscriptionId));
  await db
    .insert(schema.subscriptions)
    .values(input)
    .onConflictDoUpdate({
      target: schema.subscriptions.stripeSubscriptionId,
      set: { status: input.status, plan: input.plan, interval: input.interval, currentPeriodEnd: input.currentPeriodEnd, cancelAtPeriodEnd: input.cancelAtPeriodEnd, updatedAt: new Date() },
    });
  await applyPlan(input.userId, input.orgId);
  // Email audit (3 Dec 2026): a Plus, Business or Brand subscription that just went past_due gets the "update your
  // card" email, even when Stripe's invoice.payment_failed event is missed or arrives later.
  // UK subscription rules (31 Dec 2026): the key terms in writing after payment, and a written confirmation (with the
  // end date) when the plan is cancelled online. Each once per subscription, whichever webhook arrives first.
  if (!before && input.userId && (input.status === 'active' || input.status === 'trialing')) await sendSubscriptionStartedEmail({ ...input, userId: input.userId });
  const becameCancelled = (input.cancelAtPeriodEnd && !before?.cancelAtPeriodEnd) || (input.status === 'canceled' && before?.status !== 'canceled' && !before?.cancelAtPeriodEnd);
  if (before && becameCancelled && input.userId) await sendSubscriptionCancelledEmail({ ...input, userId: input.userId, startedAt: before.createdAt });
  if (input.status === 'past_due' && before?.status !== 'past_due' && input.userId) {
    await sendPaymentFailedEmail({ ...input, userId: input.userId });
  }
  if (input.orgId && (input.plan === 'business' || input.plan === 'brand') && input.status === 'active' && input.userId) {
    await unlock(input.userId, 'business-verified').catch(() => undefined);
  }
}

/** Dev mock: activates a subscription without Stripe. */
export async function mockSubscribe(id: string, user: User) {
  const [, plan, interval, ownerId] = id.split('_') as [string, PlanName, Interval, string];
  if (!SUBSCRIPTION_PRICES[plan]) throw badRequest('Unknown plan');
  const orgId = plan === 'plus' ? null : ownerId;
  await upsertSubscription({
    stripeSubscriptionId: `${id}_${Date.now()}`,
    plan,
    interval,
    status: 'active',
    userId: user.id,
    orgId,
    currentPeriodEnd: new Date(Date.now() + (interval === 'year' ? 365 : 30) * 86400_000),
    cancelAtPeriodEnd: false,
  });
}

const DAY = 86400_000;
const once = async (k: string, days: number) => {
  try {
    return (await redis.set(k, '1', 'EX', days * 86400, 'NX')) === 'OK';
  } catch {
    return true; // Redis down: send anyway; the email's idempotency key still stops a double send within 24 h
  }
};
const managePathFor = (orgId: string | null) => (orgId ? '/dashboard/orgs' : '/dashboard/billing');

export async function sendSubscriptionStartedEmail(sub: { stripeSubscriptionId: string; plan: PlanName; interval: Interval; userId: string; orgId: string | null }) {
  if (!(await once(key('sub-started-email', sub.stripeSubscriptionId), 400))) return false;
  const price = SUBSCRIPTION_PRICES[sub.plan]?.[sub.interval];
  if (price === undefined) return false;
  await quietly(emailUser(sub.userId, templates.subscriptionStarted(sub.plan, sub.interval, price, managePathFor(sub.orgId)), { idempotencyKey: `sub-started-${sub.stripeSubscriptionId}` }));
  return true;
}

/** Within 14 days of the start, or (yearly plans) of the latest renewal: Aku's wording promises a full refund then. */
export function inRefundWindow(sub: { interval: Interval; currentPeriodEnd: Date | null; startedAt: Date | null }, now = new Date()): boolean {
  const within = (d: Date | null) => !!d && now.getTime() - d.getTime() >= 0 && now.getTime() - d.getTime() <= 14 * DAY;
  if (within(sub.startedAt)) return true;
  if (sub.interval !== 'year' || !sub.currentPeriodEnd) return false;
  const renewed = new Date(sub.currentPeriodEnd);
  renewed.setUTCFullYear(renewed.getUTCFullYear() - 1);
  return within(renewed);
}

export async function sendSubscriptionCancelledEmail(sub: { stripeSubscriptionId: string; plan: PlanName; interval: Interval; status: string; userId: string; orgId: string | null; currentPeriodEnd: Date | null; startedAt: Date | null }) {
  const ended = sub.status === 'canceled' || !sub.currentPeriodEnd || sub.currentPeriodEnd.getTime() <= Date.now();
  const endDate = ended ? new Date() : sub.currentPeriodEnd!;
  const endsOn = endDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (!(await once(key('sub-cancelled-email', sub.stripeSubscriptionId, endDate.toISOString().slice(0, 10)), 60))) return false;
  const refundDue = inRefundWindow(sub);
  await quietly(emailUser(sub.userId, templates.subscriptionCancelled(sub.plan, endsOn, ended, refundDue, managePathFor(sub.orgId)), { idempotencyKey: `sub-cancelled-${sub.stripeSubscriptionId}` }));
  if (refundDue) await quietly(emailAdmins(templates.adminRefundDue(sub.plan)));
  return true;
}

/**
 * "Payment failed: update your card", at most once per subscription per billing period, whichever webhook arrives first
 * (invoice.payment_failed, or the subscription turning past_due). Fixed wording, links to our Billing page only.
 */
export async function sendPaymentFailedEmail(sub: { stripeSubscriptionId: string; plan: string; userId: string; orgId: string | null; currentPeriodEnd: Date | null }) {
  const period = sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString().slice(0, 10) : 'none';
  const once = key('payment-failed-email', sub.stripeSubscriptionId, period);
  try {
    if ((await redis.set(once, '1', 'EX', 40 * 86400, 'NX')) !== 'OK') return false;
  } catch {
    /* Redis down: send anyway; the email's idempotency key still stops a double send within 24 h */
  }
  await quietly(emailUser(sub.userId, templates.paymentFailed(sub.plan, sub.orgId ? '/dashboard/orgs' : '/dashboard/billing'), { idempotencyKey: `payment-failed-${sub.stripeSubscriptionId}-${period}` }));
  return true;
}

export function subscriptionFromStripe(sub: Stripe.Subscription) {
  const m = sub.metadata ?? {};
  const item = sub.items?.data?.[0] as (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined;
  const periodEnd = item?.current_period_end ?? (sub as unknown as { current_period_end?: number }).current_period_end;
  // The price is the truth (portal upgrades/downgrades change it, not the metadata); metadata is the fallback.
  const fromPrice = planFromPrice(item?.price);
  return {
    stripeSubscriptionId: sub.id,
    plan: fromPrice?.plan ?? (m.plan as PlanName) ?? 'plus',
    interval: fromPrice?.interval ?? (m.interval as Interval) ?? 'month',
    status: sub.status,
    userId: m.userId || null,
    orgId: m.orgId || null,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
  };
}

/** Handles one verified Stripe event (idempotent by event id). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Why a Stripe event is not FlatMeta's, or null when it is ours to process. Checked before any database call.
 * 7 Dec 2026 (Aku): the Stripe account is shared by MeWeBe's sites; checkout.session.expired events from other
 * products (no venture tag, an order id that is not a UUID) failed the Postgres uuid cast (22P02) and answered 500
 * 499 times, which risks Stripe disabling the endpoint. Every FlatMeta Checkout since 0021 carries venture=flatmeta.
 */
export function foreignStripeEvent(event: Stripe.Event): 'venture' | 'order_id' | null {
  const obj = event.data.object as { metadata?: Record<string, string> | null; client_reference_id?: string | null; parent?: { subscription_details?: { metadata?: Record<string, string> | null } | null } | null };
  // 0021: an object tagged for another site is never ours.
  if (otherVenture(obj.metadata) || otherVenture(obj.parent?.subscription_details?.metadata)) return 'venture';
  if (event.type.startsWith('checkout.session.')) {
    if (obj.metadata?.venture !== stripeVenture()) return 'venture';
    const orderId = obj.metadata?.orderId ?? obj.client_reference_id;
    if (orderId && !UUID_RE.test(orderId)) return 'order_id';
  }
  return null;
}

export async function handleStripeEvent(event: Stripe.Event) {
  const foreign = foreignStripeEvent(event);
  if (foreign) {
    logger.info({ id: event.id, type: event.type, reason: foreign }, 'stripe event not for FlatMeta: ignored (200)');
    return { duplicate: false, ignored: foreign };
  }
  const inserted = await db.insert(schema.stripeEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning();
  if (!inserted.length) return { duplicate: true };
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object as Stripe.Checkout.Session;
      // The hidden live test purchase: recorded, never fulfilled (no plan, land or credits).
      if (isTestPurchase(s)) {
        await recordTestPurchase({ event: event.type, session: s.id, paymentIntent: typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? null), amountCents: s.amount_total ?? null, status: s.payment_status ?? null });
        break;
      }
      if (s.mode === 'payment' && s.payment_status === 'paid') {
        const orderId = s.metadata?.orderId ?? s.client_reference_id;
        if (orderId) await fulfilOrder(orderId, typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id);
      }
      if (s.mode === 'subscription' && s.subscription) {
        const sub = await (await stripe()).subscriptions.retrieve(typeof s.subscription === 'string' ? s.subscription : s.subscription.id);
        await upsertSubscription(subscriptionFromStripe(sub));
      }
      break;
    }
    case 'checkout.session.expired': {
      const s = event.data.object as Stripe.Checkout.Session;
      if (isTestPurchase(s)) break; // the hidden test purchase has no order
      const orderId = s.metadata?.orderId ?? s.client_reference_id;
      if (orderId) await expireOrder(orderId);
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await upsertSubscription(subscriptionFromStripe(event.data.object as Stripe.Subscription));
      break;
    case 'invoice.payment_failed': {
      // Since API version 2025-03-31 the subscription sits under invoice.parent.subscription_details.
      const inv = event.data.object as Stripe.Invoice & { subscription?: string | { id: string } | null };
      const parentSub = (inv as { parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null }).parent?.subscription_details?.subscription;
      const ref = parentSub ?? inv.subscription ?? null;
      const subId = typeof ref === 'string' ? ref : (ref?.id ?? null);
      if (subId) {
        const [sub] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.stripeSubscriptionId, subId));
        if (sub?.userId) {
          await notify(sub.userId, 'payment_failed', { plan: sub.plan, attempt: inv.attempt_count ?? 1 });
          // One email per subscription and billing period, however often Stripe retries (and with past_due, above).
          await sendPaymentFailedEmail({ ...sub, userId: sub.userId });
        } else logger.warn({ subscription: subId }, 'invoice.payment_failed for an unknown subscription');
      }
      break;
    }
    case 'charge.refunded': {
      const ch = event.data.object as Stripe.Charge;
      const pi = typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.payment_intent?.id;
      // A refunded live test purchase (charges carry the payment intent's metadata): recorded; there is no order.
      if (isTestPurchase(ch)) {
        await recordTestPurchase({ event: event.type, paymentIntent: pi ?? null, charge: ch.id, refundedCents: ch.amount_refunded, refunded: ch.refunded ? 1 : 0 });
        break;
      }
      if (pi) {
        const [order] = await db.select().from(schema.orders).where(eq(schema.orders.stripePaymentIntent, pi));
        if (order && order.status === 'paid' && ch.refunded) await refundOrder({ ...order, stripePaymentIntent: null }, 'Refunded in Stripe');
      }
      break;
    }
  }
  return { duplicate: false };
}

/**
 * GL4: which Stripe account the keys belong to. Payments must go to the one account named exactly
 * STRIPE_ACCOUNT_NAME (empty = APP_NAME, e.g. "FlatMeta"; a shared account such as "Mewebe.com Sites" is set there) inside the boss's Stripe Organisation. Stripe's API shows the account's name, id and mode, not the
 * Organisation, so membership is confirmed in the dashboard (docs/golive/MANUAL-STEPS.md → Payments).
 */
export interface StripeAccountInfo { id: string; name: string | null; country: string | null; chargesEnabled: boolean; livemode: boolean; nameMatches: boolean }
export async function stripeAccountInfo(): Promise<StripeAccountInfo | null> {
  if (!config.STRIPE_SECRET_KEY) return null;
  const s = await stripe();
  const a = await s.accounts.retrieveCurrent();
  const name = a.settings?.dashboard?.display_name || a.business_profile?.name || null;
  return { id: a.id, name, country: a.country ?? null, chargesEnabled: !!a.charges_enabled, livemode: config.STRIPE_SECRET_KEY.includes('_live_'), nameMatches: name === stripeAccountName() };
}

