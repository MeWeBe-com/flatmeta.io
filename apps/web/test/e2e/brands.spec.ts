import { expect, test } from '@playwright/test';

/** G12: the companies directory, the reserved label, and claiming by DNS TXT record. */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

test('brands directory, reserved label and DNS claim', async ({ page, request }) => {
  const dir = (await (await request.get('/api/v1/brands')).json()) as { brands: { slug: string; title: string }[] };
  test.skip(!dir.brands.length, 'no public company plots in this database');
  await page.goto('/brands');
  await expect(page.getByRole('heading', { level: 1, name: 'Companies on FlatMeta' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Countries' })).toBeVisible();
  // The first company the page itself shows (it caches the list for 5 minutes while other tests add companies),
  // opened by its address (test data can hold two companies with the same name). Its title comes from the API.
  // The cached list can also hold a company another test has since hidden: use the first one the API still serves.
  let first: { slug: string; title: string } | null = null;
  for (const href of await page.locator('main a[href^="/p/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''))) {
    const slug = href.replace(/^\/p\//, '');
    const res = await request.get(`/api/v1/plots/${slug}`);
    if (res.ok()) {
      first = { slug, title: ((await res.json()) as { plot: { title: string } }).plot.title };
      break;
    }
  }
  expect(first, 'a company on /brands that is still public').not.toBeNull();
  await page.locator(`main a[href="/p/${first!.slug}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/p/${first!.slug}$`));
  await expect(page.getByTestId('reserved-label')).toHaveText(`Reserved for ${first!.title}, not affiliated with FlatMeta.`);

  // The sitemap lists the directory.
  expect(await (await request.get('/sitemap-pages.xml')).text()).toContain('/brands</loc>');

  // Claim by DNS: signed in, the page shows the exact TXT record, and checking without it explains what's missing.
  const email = `dns-${Date.now().toString(36)}@test.dev`;
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  await page.request.post('/api/v1/auth/verify-code', { data: { email, code: devCode } });
  await page.goto(`/claim/${first!.slug}`);
  await page.getByRole('button', { name: 'Verify with a DNS record' }).click();
  const dns = page.getByRole('region', { name: 'DNS verification' });
  await expect(dns).toContainText('TXT');
  await expect(dns).toContainText('_flatmeta.');
  await expect(dns).toContainText('flatmeta-verify=');
  await dns.getByRole('button', { name: 'Check the record' }).click();
  await expect(dns.getByRole('alert')).toContainText(/couldn.t find the TXT record/i);
});

test('brands by city: index links every city, the city page lists its companies, unknown cities 404', async ({ page, request }) => {
  const { cities } = (await (await request.get('/api/v1/brands/cities')).json()) as { cities: { slug: string; name: string; count: number }[] };
  test.skip(!cities.length, 'no city with three or more public company plots in this database');
  for (const c of cities) expect(c.count).toBeGreaterThanOrEqual(3);
  await page.goto('/brands');
  const list = page.getByTestId('brands-cities');
  await expect(page.getByRole('heading', { level: 2, name: 'Browse by city' })).toBeVisible();
  await expect(list.getByRole('link')).toHaveCount(cities.length);
  const city = cities[0]!;
  await list.getByRole('link', { name: new RegExp(`^${city.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · `) }).click();
  await expect(page).toHaveURL(new RegExp(`/brands/city/${city.slug}$`));
  await expect(page.getByRole('heading', { level: 1, name: `Companies in ${city.name} on FlatMeta` })).toBeVisible();
  await expect(page.getByTestId('brands-city-intro')).toHaveText(`${city.count} companies headquartered in or near ${city.name} have land reserved next to their headquarters on the FlatMeta map. Each plot is unclaimed until the company verifies it.`);
  await expect(page.getByTestId('brands-individual-cta').getByRole('link', { name: 'Your first square is free.' })).toHaveAttribute('href', '/?claim');
  const html = await (await request.get(`/brands/city/${city.slug}`)).text();
  expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"]+/brands/city/${city.slug}"`));
  // The search box keeps the city path.
  await expect(page.getByRole('search')).toHaveAttribute('action', `/brands/city/${city.slug}`);
  expect(await (await request.get('/sitemap-pages.xml')).text()).toContain(`/brands/city/${city.slug}</loc>`);
  expect((await request.get('/brands/city/no-such-city-anywhere')).status()).toBe(404);
});
