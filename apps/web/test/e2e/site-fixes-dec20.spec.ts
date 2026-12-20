import { expect, test } from '@playwright/test';

/** Site fixes 20 Dec 2026 (re-issued from 16 Dec): /business copy and the brands strip. */
test.skip(({ isMobile }) => !!isMobile, 'same HTML on mobile');

const dec = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('fix 1: /business meta tags and How it works step 3 drop the "AI agents find" promise', async ({ request }) => {
  const res = await request.get('/business');
  expect(res.status()).toBe(200);
  const html = dec(await res.text());
  const desc = 'A verified page for your business on a world map people explore, with hours, offers and booking links that search engines and AI tools can read.';
  for (const tag of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    expect(html.split(`<meta ${tag} content="${desc}"`).length - 1, tag).toBe(1);
  }
  expect(html).not.toContain('AI agents find');
  expect(html).not.toContain('readable by AI agents over');
  expect(html).toContain('Go live');
  expect(html).toContain('Your page goes into our sitemaps as schema.org data, is available to AI tools over our MCP server, and glows on the map.');
});

test('fix 2: the founding-customer offer names only channels that exist (no blog)', async ({ request }) => {
  for (const path of ['/business', '/pricing']) {
    const html = dec(await (await request.get(path)).text());
    expect(html, path).not.toContain('on our blog');
    if (html.includes('data-testid="founding-offer"')) {
      expect(html, path).toContain('Your story featured on our Facebook Page and Instagram, if you want it (you approve every word).');
    }
  }
});

test('fix 3: the /business brands strip never badges a reserved template plot "Showcase"', async ({ request }) => {
  const html = dec(await (await request.get('/business')).text());
  const at = html.indexOf('Brands: your landmark is waiting');
  expect(at).toBeGreaterThan(0);
  const section = html.slice(at, html.indexOf('</section>', at));
  const cards = [...section.matchAll(/<a[^>]+href="\/p\/[^"]+"[\s\S]*?<\/a>/g)].map((m) => m[0]);
  for (const card of cards) {
    if (/Reserved for [^<]*not affiliated/.test(card)) expect(card).not.toMatch(/>Showcase</);
  }
});

test('fix 4: /for/wedding-venues is indexable, in the sitemap and llms.txt, with one h1, FAQPage JSON-LD and links in', async ({ request }) => {
  const res = await request.get('/for/wedding-venues');
  expect(res.status()).toBe(200);
  const html = dec(await res.text());
  expect([...html.matchAll(/<h1\b/g)]).toHaveLength(1);
  expect(html).toContain('A page for your wedding venue, at its real address</h1>');
  expect(html).toMatch(/<link rel="canonical" href="[^"]*\/for\/wedding-venues"/);
  // Indexable exactly like its sibling /for/local-businesses (a non-production stack noindexes every page).
  const robots = (h: string) => h.match(/<meta name="robots" content="([^"]*)"/)?.[1] ?? null;
  const sibling = dec(await (await request.get('/for/local-businesses')).text());
  expect(robots(html)).toBe(robots(sibling));
  expect(html).toContain('<title>Wedding venue page on the map · FlatMeta</title>');
  for (const h2 of ['What you get', 'What to write on your page', 'Questions']) expect(html).toMatch(new RegExp(`<h2[^>]*>${h2}</h2>`));
  const ld = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([^<]+)<\/script>/g)].flatMap((m) => [JSON.parse(m[1]!)].flat()) as Record<string, unknown>[];
  const faq = ld.find((x) => x['@type'] === 'FAQPage') as { mainEntity: unknown[] } | undefined;
  expect(faq?.mainEntity).toHaveLength(3);
  expect(html).toContain('href="/?claim"');
  expect(html).toContain('href="/pricing"');
  // Hours, offers and booking are Business features: no sentence pairs them with "free".
  const body = html.slice(html.indexOf('<h1'), html.indexOf('How FlatMeta compares'));
  const text = body.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
  for (const sentence of text.split(/(?<=[.!?;])\s+/)) {
    if (/\bfree\b/i.test(sentence)) expect(sentence, sentence).not.toMatch(/\b(hours|offers?|booking)\b/i);
  }
  expect(await (await request.get('/sitemap-pages.xml')).text()).toContain('/for/wedding-venues</loc>');
  expect(await (await request.get('/llms.txt')).text()).toContain('/for/wedding-venues');
  expect(await (await request.get('/for/local-businesses')).text()).toContain('href="/for/wedding-venues"');
});
