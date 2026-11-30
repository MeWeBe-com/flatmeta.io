import { z } from 'zod';
import type { App } from '../app.js';
import { notFound } from '../lib/errors.js';
import { createTestCheckout, TEST_PURCHASE_CENTS, TEST_PURCHASE_CURRENCY, testCheckoutTokenOk } from '../services/test-checkout.js';

/** The hidden live test purchase (services/test-checkout.ts, which lists everything to delete when it goes). */
export default async function testCheckoutRoutes(app: App) {
  // Hidden live test purchase (services/test-checkout.ts): 404 unless production, a live key and the right token.
  // Not in the OpenAPI document, no sign-in needed, rate-limited per IP.
  const testToken = z.object({ token: z.string().max(64) });
  app.get(
    '/v1/billing/test-checkout/:token',
    { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } }, schema: { hide: true, params: testToken } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow');
      if (!testCheckoutTokenOk(req.params.token)) throw notFound('Page');
      return { ok: true, amountCents: TEST_PURCHASE_CENTS, currency: TEST_PURCHASE_CURRENCY };
    },
  );
  app.post(
    '/v1/billing/test-checkout/:token',
    { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } }, schema: { hide: true, params: testToken } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store');
      if (!testCheckoutTokenOk(req.params.token)) throw notFound('Page');
      return { url: await createTestCheckout() };
    },
  );
}
