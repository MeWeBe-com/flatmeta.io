import { expect, test } from '@playwright/test';

/** Growth: the "Find us on FlatMeta" badge plot owners embed on their own websites (app/p/[slug]/badge.svg). */
test.skip(({ isMobile }) => !!isMobile, 'same responses on mobile');

test('a public plot has an embeddable SVG badge; an unknown slug is a 404', async ({ request }) => {
  // /p/tesla exists wherever the company showcase is loaded (staging, production); a fresh CI database has the seed only.
  const slug = (await request.get('/api/v1/plots/tesla').catch(() => null))?.ok() ? 'tesla' : 'flatmeta-hq';
  const res = await request.get(`/p/${slug}/badge.svg`);
  expect(res.status()).toBe(200);
  const h = res.headers();
  expect(h['content-type']).toMatch(/^image\/svg\+xml/);
  expect(h['cache-control']).toMatch(/public/);
  // Other sites may show it in an <img>.
  expect(h['cross-origin-resource-policy']).toBe('cross-origin');
  const svg = await res.text();
  expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(svg).toContain('Find us on FlatMeta');
  expect(svg).not.toMatch(/<script/i);

  const missing = await request.get('/p/no-such-plot-anywhere/badge.svg');
  expect(missing.status()).toBe(404);
});
