import { expect, test } from '@playwright/test';

/** GL7: buyer-intent and comparison pages render, carry FAQPage + BreadcrumbList JSON-LD, and are in the sitemap. */
const ld = async (page: import('@playwright/test').Page) =>
  (await page.locator('script[type="application/ld+json"]').allTextContents()).map((t) => JSON.parse(t) as Record<string, unknown>);

test('for/ and compare/ pages: one h1, canonical, FAQ and breadcrumbs JSON-LD', async ({ page }) => {
  for (const path of ['/for/local-businesses', '/for/brands', '/for/creators', '/for/wedding-venues', '/compare/google-business-profile', '/compare/linktree', '/compare/earth2']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`${path}$`));
    const types = (await ld(page)).map((x) => x['@type']);
    expect(types, path).toEqual(expect.arrayContaining(['FAQPage', 'BreadcrumbList', 'Organization']));
    const title = await page.title();
    expect(title.length, title).toBeLessThanOrEqual(60);
    expect((title.match(/FlatMeta/g) ?? []).length, title).toBe(1);
  }
  await page.goto('/compare/linktree');
  await expect(page.getByTestId('compare-table').locator('tbody tr')).toHaveCount(5);
  await expect(page.getByText(/not affiliated with it/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Claim free land' })).toBeVisible();
  // An unknown slug is a real 404.
  expect((await page.goto('/compare/nope'))?.status()).toBe(404);
});

test('guides index (site fixes 11 Dec 2026, fix 3): one h1, canonical, JSON-LD, noindex and out of the sitemap until a guide is published', async ({ page, request }) => {
  const res = await page.goto('/guides');
  expect(res?.status()).toBe(200);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveText('Guides for local businesses');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/guides$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /(^|,\s*)follow/);
  const types = (await ld(page)).map((x) => x['@type']);
  expect(types).toEqual(expect.arrayContaining(['BreadcrumbList', 'Organization']));
  await expect(page.locator('#main a[href="/for/local-businesses"]')).toBeVisible();
  const pages = await (await request.get('/sitemap-pages.xml')).text();
  expect(pages).not.toContain('/guides');
  expect(await (await request.get('/llms.txt')).text()).not.toContain('/guides');
});

test('pricing has SoftwareApplication with real offers; sitemap index has lastmod; new pages listed', async ({ page, request }) => {
  await page.goto('/pricing');
  const app = (await ld(page)).find((x) => x['@type'] === 'SoftwareApplication') as { offers?: { price: string }[] } | undefined;
  expect(app?.offers?.length).toBeGreaterThan(0);
  const index = await (await request.get('/sitemap.xml')).text();
  expect(index).toMatch(/<sitemap><loc>[^<]+sitemap-pages\.xml<\/loc><lastmod>\d{4}-\d\d-\d\dT/);
  const pages = await (await request.get('/sitemap-pages.xml')).text();
  for (const p of ['/for/local-businesses', '/compare/earth2']) expect(pages).toContain(p);
  const llms = await (await request.get('/llms.txt')).text();
  expect(llms).toContain('## Comparisons');
});

test('GL3z: email addresses in the HTML sit inside email_off markers (Cloudflare obfuscation breaks hydration)', async ({ request }) => {
  for (const path of ['/pricing', '/business', '/for/local-businesses', '/legal/privacy']) {
    const html = await (await request.get(path)).text();
    // Text outside <script> and outside the markers must not hold an address.
    const outside = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, '');
    expect(outside.match(/[A-Z0-9._%+-]+@[A-Z0-9-]+\.[A-Z.]{2,}/gi) ?? [], path).toEqual([]);
    expect(html, path).toContain('<!--email_off-->');
  }
});

test('14 Dec fix 3: /business makes no unsourced AI trend claim or recommendation promise', async ({ request }) => {
  for (const path of ['/business', '/pricing']) {
    const html = await (await request.get(path)).text();
    for (const gone of ['local recommendations every month', 'so assistants can recommend you', 'readable by AI assistants']) {
      expect(html, `${path}: ${gone}`).not.toContain(gone);
    }
  }
  const html = await (await request.get('/business')).text();
  expect(html).toContain('People now ask AI assistants as well as Google where to eat, shop and book.');
  expect(html).toContain('available to AI tools through our API and MCP server');
});

test('14 Dec fix 4: /business has a descriptive title in <title>, og:title and twitter:title', async ({ page }) => {
  const want = 'FlatMeta for Business: verified map pages for shops & brands';
  await page.goto('/business');
  await expect(page).toHaveTitle(want);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', want);
  await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', want);
  await expect(page.locator('h1')).toHaveCount(1);
});
