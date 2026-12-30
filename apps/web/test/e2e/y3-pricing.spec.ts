import { expect, test } from '@playwright/test';

/**
 * Y3.0 (23 Dec 2026, owner): land is $1 a square everywhere, each person's first square is free, then $1 a square.
 * Checkout (API), /pricing, the claim panel's sum and the site's copy all say exactly that.
 */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

test('pricing shows $1 a square with the first square free; the API agrees', async ({ page, request }) => {
  const plans = (await (await request.get('/api/v1/billing/plans')).json()) as { landCellPriceCents: number; freeFirstCells: number; tiers: { priceCents: number }[]; plans: { features: string[] }[] };
  expect([plans.landCellPriceCents, plans.freeFirstCells]).toEqual([100, 1]);
  expect(new Set(plans.tiers.map((t) => t.priceCents))).toEqual(new Set([100]));
  expect(JSON.stringify(plans.plans)).not.toContain('off land');

  await page.goto('/pricing');
  await expect(page.getByRole('heading', { name: 'Land: $1 a square' })).toBeVisible();
  const examples = page.getByLabel('What a first plot costs');
  await expect(examples).toContainText('Free');
  await expect(examples).toContainText('$3'); // 2×2
  await expect(examples).toContainText('$8'); // 3×3
  await expect(examples).toContainText('$99'); // 10×10
  const text = await page.locator('main, #main').first().innerText();
  expect(text).not.toMatch(/\/cell|2×2 outside|by zone/);
});

test('a first 2×2 plot quotes $3 (first square free), a single first square is free', async ({ page }) => {
  const email = `y3-${Date.now().toString(36)}@test.dev`;
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  await page.request.post('/api/v1/auth/verify-code', { data: { email, code: devCode } });
  const gx = 76000 + Math.floor(Math.random() * 8000);
  const gy = 90000 + Math.floor(Math.random() * 8000);
  const quote = async (w: number) => ((await (await page.request.post('/api/v1/plots/quote', { data: { minGx: gx, minGy: gy, maxGx: gx + w - 1, maxGy: gy + w - 1 } })).json()) as { quote: { totalCents: number; free: boolean; freeCells: number } }).quote;
  expect(await quote(1)).toMatchObject({ totalCents: 0, free: true, freeCells: 1 });
  expect(await quote(2)).toMatchObject({ totalCents: 300, free: false, freeCells: 1 });
  expect(await quote(3)).toMatchObject({ totalCents: 800, free: false, freeCells: 1 });
});

test('no public page still states the old land prices', async ({ request }) => {
  for (const path of ['/', '/pricing', '/about', '/about/facts', '/legal/terms', '/business', '/for/gifts', '/for/local-businesses', '/llms.txt', '/demo']) {
    const body = await (await request.get(path)).text();
    expect(body, path).not.toMatch(/up to 2×2|up to 4 (cells|squares) outside|priced per cell by zone|first plot is free|Free Homestead|10% off land/);
  }
});

test('30 Dec: no plan carries a "Most popular" label (UK subscription contract rules)', async ({ page, request }) => {
  expect(await (await request.get('/pricing')).text()).not.toMatch(/most popular/i);
  await page.goto('/pricing');
  await expect(page.getByRole('heading', { name: 'Business', exact: true })).toBeVisible();
  await expect(page.getByText(/most popular/i)).toHaveCount(0);
});
