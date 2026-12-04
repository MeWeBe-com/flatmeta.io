import { createHmac, timingSafeEqual } from 'node:crypto';
import type Stripe from 'stripe';
import { config, publicSiteUrl, stripeMode } from '../config.js';
import { logger } from '../lib/logger.js';
import { key, redis } from '../lib/redis.js';
import { stripe, stripeVenture } from './billing.js';

/**
 * A hidden live test purchase (1 USD) the owner can make once to prove live payments end to end, then refund from
 * the Stripe dashboard. Approved by Aku, 1 Dec 2026.
 *
 * - The URL is /checkout/test/<token>. The token is an HMAC of the existing SESSION_SECRET (the repository is public,
 *   so a token written in the code would not be secret), 32 hex characters. No new secret, no .env change.
 * - Production with a live Stripe key only; everywhere else the page and the API answer 404.
 * - Stripe Checkout with inline price_data: no product or price is created in Stripe.
 * - metadata test_purchase=true: the webhook records it as a test and never fulfils anything (no plan, land or
 *   credits). A refund in the Stripe dashboard is recorded the same way.
 *
 * TO REMOVE IT (after the owner's test purchase and refund), delete:
 * - apps/api/src/services/test-checkout.ts (this file) and apps/api/src/routes/test-checkout.ts
 * - its line in apps/api/src/routes/index.ts (import + testCheckoutRoutes in the list)
 * - the three "isTestPurchase" blocks and their import in apps/api/src/services/billing.ts (handleStripeEvent)
 * - the "testCheckout" field in apps/api/src/routes/admin.ts (payments-status)
 * - apps/api/scripts/test-checkout-url.ts and the "test-checkout:url" line in apps/api/package.json
 * - apps/web/src/app/checkout/test/ and the TEST_CHECKOUT_PATH line in apps/web/src/components/cookie-notice.tsx
 * - apps/api/test/test-checkout.test.ts and apps/web/test/e2e/test-checkout.spec.ts
 * Then: grep -rn "test-checkout\|test_purchase\|TestPurchase\|TEST_CHECKOUT" apps/ should find nothing.
 */
export const TEST_PURCHASE_CENTS = 100;
export const TEST_PURCHASE_CURRENCY = 'usd';

export function testCheckoutToken(secret = config.SESSION_SECRET): string {
  return createHmac('sha256', secret).update('flatmeta-live-test-checkout-v1').digest('hex').slice(0, 32);
}

export function testCheckoutPath(): string {
  return `/checkout/test/${testCheckoutToken()}`;
}

/** Production with a live key (tests may switch it on with a mocked Stripe client). */
export function testCheckoutEnabled(): boolean {
  return config.APP_ENV === 'production' && stripeMode() === 'live';
}

/** Constant-time check of the token in the URL; false whenever the feature is off. */
export function testCheckoutTokenOk(token: string): boolean {
  if (!testCheckoutEnabled() || !/^[a-f0-9]{32}$/.test(token)) return false;
  const want = Buffer.from(testCheckoutToken());
  const got = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

// On the Checkout Session AND the PaymentIntent (payment_intent_data.metadata), so either shows it in Stripe.
const META = () => ({ test_purchase: 'true', venture: stripeVenture(), kind: 'live_test' });

export async function createTestCheckout(): Promise<string> {
  const page = `${publicSiteUrl()}${testCheckoutPath()}`;
  const session = await (await stripe()).checkout.sessions.create({
    mode: 'payment',
    metadata: META(),
    payment_intent_data: { metadata: META(), description: `${config.APP_NAME} live test purchase (refundable)` },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: TEST_PURCHASE_CURRENCY,
          unit_amount: TEST_PURCHASE_CENTS,
          product_data: { name: `${config.APP_NAME} live test purchase`, description: 'A 1 USD test of live payments. It buys nothing and is refunded.' },
        },
      },
    ],
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    success_url: `${page}?result=paid`,
    cancel_url: `${page}?result=cancelled`,
  });
  return session.url!;
}

/** What the admin payments panel shows: the last test purchases and refunds (kept 90 days). */
const LOG = () => key('live-test-purchases');
export async function recordTestPurchase(entry: Record<string, string | number | null>) {
  logger.info({ testPurchase: entry }, 'live test purchase event (no fulfilment)');
  try {
    await redis.lpush(LOG(), JSON.stringify({ at: new Date().toISOString(), ...entry }));
    await redis.ltrim(LOG(), 0, 49);
    await redis.expire(LOG(), 90 * 86400);
  } catch {
    /* the log line above is enough */
  }
}
export async function testPurchases(): Promise<Record<string, unknown>[]> {
  try {
    return (await redis.lrange(LOG(), 0, 19)).map((s) => JSON.parse(s) as Record<string, unknown>);
  } catch {
    return [];
  }
}

export const isTestPurchase = (o: { metadata?: Stripe.Metadata | null } | null | undefined) => o?.metadata?.test_purchase === 'true';
