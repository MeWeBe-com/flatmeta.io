import { expect, test } from '@playwright/test';

/**
 * The hidden live test purchase (/checkout/test/<token>) exists only on production with a live Stripe key. Anywhere
 * else (this CI stack included) every token is a 404, the API too, and robots.txt keeps /checkout out of search.
 */
test.skip(({ isMobile }) => !!isMobile, 'same responses on mobile');

test('the live test checkout is a 404 off production, for any token', async ({ request }) => {
  for (const token of ['0'.repeat(32), 'a'.repeat(32), 'not-a-token']) {
    expect((await request.get(`/checkout/test/${token}`)).status()).toBe(404);
  }
  expect((await request.get(`/api/v1/billing/test-checkout/${'0'.repeat(32)}`)).status()).toBe(404);
  expect((await request.post(`/api/v1/billing/test-checkout/${'0'.repeat(32)}`, { data: {} })).status()).toBe(404);
  const sitemaps = await Promise.all(['/sitemap-pages.xml', '/llms.txt'].map(async (p) => (await request.get(p)).text()));
  for (const s of sitemaps) expect(s).not.toContain('/checkout/test');
});
