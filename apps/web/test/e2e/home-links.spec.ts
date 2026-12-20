import { expect, test } from '@playwright/test';

/**
 * Site fixes 9 Dec 2026 (fix 2, carried over from 1, 6 and 8 Dec): the home page's server-rendered HTML links every
 * /for and /compare page, has exactly one <h1>, and no <h2> repeats it.
 */
test.skip(({ isMobile }) => !!isMobile, 'same HTML on mobile');

test('home page HTML: one h1, no h2 repeating it, crawlable links to /for and /compare', async ({ request }) => {
  const res = await request.get('/');
  expect(res.status()).toBe(200);
  const html = await res.text();
  const text = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').trim();
  const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]!));
  expect(h1s).toHaveLength(1);
  const h2s = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => text(m[1]!));
  expect(h2s).not.toContain(h1s[0]);
  expect(h2s).toContain('Who FlatMeta is for');
  expect(html).toContain('Compare: ');
  for (const href of ['/for/local-businesses', '/for/brands', '/for/creators', '/for/wedding-venues', '/compare/google-business-profile', '/compare/linktree', '/compare/earth2']) {
    expect(html, href).toContain(`href="${href}"`);
  }
});

test('the hidden audience links show up for keyboard users', async ({ page }) => {
  await page.goto('/');
  const link = page.getByRole('navigation', { name: 'Who FlatMeta is for' }).getByRole('link', { name: 'For local businesses' });
  await expect(link).toHaveAttribute('href', '/for/local-businesses');
  await link.focus();
  await expect(link).toBeVisible();
});

test('/for/local-businesses: one "Do I need a website?" answer, its source linked, the same text in FAQPage JSON-LD', async ({ request }) => {
  const html = await (await request.get('/for/local-businesses')).text();
  expect(html.match(/<h3[^>]*>Do I need a website\?<\/h3>/g)).toHaveLength(1);
  expect(html).toContain('href="https://www.gov.uk/government/statistics/uk-business-data-survey-2026/uk-business-data-survey-2026"');
  const ld = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([^<]+)<\/script>/g)].map((m) => JSON.parse(m[1]!));
  const faq = ld.find((x) => x['@type'] === 'FAQPage') as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
  const q = faq.mainEntity.find((e) => e.name === 'Do I need a website?')!;
  expect(q.acceptedAnswer.text).toContain('About one in four UK sole traders still has no website (UK Business Data Survey 2026).');
});

test('home page HTML: the short business intro under "Who FlatMeta is for" (site fixes 10 Dec, fix 2)', async ({ request }) => {
  const html = await (await request.get('/')).text();
  // Count the text in the page itself, not in Next's script payload that repeats it.
  const markup = html.replace(/<script\b[\s\S]*?<\/script>/g, '');
  expect(markup.match(/alongside your Google Business Profile/g)).toHaveLength(1);
  expect(html.match(/<h1\b/g)).toHaveLength(1);
  const nav = html.slice(html.indexOf('id="who-for"'), html.indexOf('href="/for/local-businesses"'));
  expect(nav).toContain('FlatMeta is a shared world map. Claim a plot at your real address');
});

test('/for/local-businesses: TikTok/Instagram bio question, visible and in FAQPage JSON-LD with four Q&As (site fixes 10 Dec, fix 4)', async ({ request }) => {
  const html = await (await request.get('/for/local-businesses')).text();
  expect(html.match(/<h3[^>]*>Can I link my FlatMeta page from TikTok or Instagram\?<\/h3>/g)).toHaveLength(1);
  const ld = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([^<]+)<\/script>/g)].map((m) => JSON.parse(m[1]!));
  const faq = ld.find((x) => x['@type'] === 'FAQPage') as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
  expect(faq.mainEntity).toHaveLength(4);
  const q = faq.mainEntity.find((e) => e.name === 'Can I link my FlatMeta page from TikTok or Instagram?')!;
  expect(q.acceptedAnswer.text).toContain('put it in your TikTok or Instagram bio');
});
