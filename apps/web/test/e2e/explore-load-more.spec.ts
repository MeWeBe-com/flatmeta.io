import { expect, test, type Page } from '@playwright/test';

/**
 * 30 Dec 2026: /explore showed both "Load more" and a pager ("Page 1 · Next"). People get Load more only; search
 * engines still reach every ?page=N (rel=prev/next in the head, plain links hidden from people).
 */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

const cards = (page: Page) => page.locator('#main a[href^="/p/"]');
async function settled(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(cards(page).first()).toBeVisible({ timeout: 30_000 });
}

test('only Load more is visible; search engines still get rel=next/prev and plain ?page= links', async ({ page, request }) => {
  const html = await (await request.get('/explore')).text();
  const head = html.slice(0, html.indexOf('</head>'));
  test.skip(!/href="\/explore\?page=2"/.test(html), 'fewer than two pages of plots in this database');
  expect(head).toMatch(/<link[^>]+rel="next"[^>]+href="\/explore\?page=2"|<link[^>]+href="\/explore\?page=2"[^>]+rel="next"/);
  expect(html).toMatch(/<a[^>]+href="\/explore\?page=2"[^>]*>/);
  const two = await (await request.get('/explore?page=2')).text();
  expect(two.slice(0, two.indexOf('</head>'))).toMatch(/rel="prev"/);

  await page.goto('/explore');
  await settled(page);
  await expect(page.getByTestId('explore-load-more')).toBeVisible();
  await expect(page.getByText(/^Page \d+$/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /^(Next|Previous)$/ })).toHaveCount(0);
  await expect(page.getByTestId('explore-crawl-links')).toBeHidden();
});

test('Load more appends in place, keeps the scroll position, shows loading and writes ?page=N', async ({ page }) => {
  await page.goto('/explore');
  await settled(page);
  const button = page.getByTestId('explore-load-more');
  test.skip(!(await button.isVisible().catch(() => false)), 'only one batch of plots in this database');
  const before = await cards(page).count();
  const firstSlug = await cards(page).first().getAttribute('href');
  await button.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => window.scrollY);
  // Slow the next batch down a little so the loading state can be seen.
  await page.route(/\/api\/v1\/plots\?.*cursor=24(&|$)/, async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    await route.continue();
  });
  await button.click();
  await expect(button).toHaveAttribute('aria-busy', 'true');
  await expect(button).toContainText('Loading');
  await expect.poll(() => cards(page).count(), { timeout: 20_000 }).toBeGreaterThan(before);
  expect(await cards(page).first().getAttribute('href')).toBe(firstSlug); // appended, not replaced
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y)).toBeLessThan(120); // no jump to the top
  await expect(page).toHaveURL(/\/explore\?page=2$/);
  // Refresh keeps the place: the same plots from the top, not only page 2.
  const shown = await cards(page).count();
  await page.reload();
  await settled(page);
  await expect.poll(() => cards(page).count(), { timeout: 20_000 }).toBe(shown);
  expect(await cards(page).first().getAttribute('href')).toBe(firstSlug);
});

test('every tab and category starts again at the first batch, and Load more works there too', async ({ page }) => {
  await page.goto('/explore?page=2');
  await settled(page);
  for (const tab of ['New', 'Most loved', 'Showcase', 'Businesses', 'Trending']) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page).not.toHaveURL(/page=/); // a new tab starts at the first batch
    // The new tab's first batch replaces the old list (which stays on screen until it arrives).
    await expect.poll(() => cards(page).count(), { timeout: 20_000, message: tab }).toBeLessThanOrEqual(24);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const n = await cards(page).count();
    const more = page.getByTestId('explore-load-more');
    if (await more.isVisible().catch(() => false)) {
      await more.click();
      await expect.poll(() => cards(page).count(), { timeout: 20_000 }).toBeGreaterThan(n);
      if (tab !== 'Trending') await expect(page).not.toHaveURL(/page=/); // only the default list writes ?page=
    } else {
      expect(n, `${tab}: no button means no more plots`).toBeLessThan(24);
    }
  }
  // A category chip resets too, and toggling it off brings back the full list.
  const chip = page.getByRole('button', { name: 'Culture', exact: true });
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/category=culture/);
  await expect.poll(() => cards(page).count(), { timeout: 20_000 }).toBeLessThanOrEqual(24);
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
});
