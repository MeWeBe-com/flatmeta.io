import { expect, test } from '@playwright/test';

/**
 * 9 Dec 2026 (Aku, first impression #8 and item 7): the home page Live panel is not shown when the feed is empty
 * (staff and QA activity is filtered by the API, see apps/api/test/internal-accounts.test.ts), and the home page
 * navigation links to Pricing.
 */
test.skip(({ isMobile }) => !!isMobile, 'the right rail and the top navigation are desktop layouts');

test('an empty Live feed hides the panel; with activity it shows', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
  await page.route('**/world/activity?*', (r) => r.fulfill({ json: { activity: [] } }));
  await page.goto('/');
  await page.keyboard.press('Shift'); // the map starts on the first interaction (QA4)
  await expect(page.getByRole('button', { name: 'Map data credits' })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('live-panel')).toHaveCount(0);
  await expect(page.getByText('Quiet this week')).toHaveCount(0);

  await page.unroute('**/world/activity?*');
  const now = new Date().toISOString();
  await page.route('**/world/activity?*', (r) =>
    r.fulfill({ json: { activity: [{ id: 'a1', kind: 'achievement', actorUserId: 'u1', plotId: null, countryCode: null, lat: null, lng: null, payload: { name: 'Founder' }, createdAt: now, actor: { id: 'u1', username: 'happy_owner', displayName: 'Happy Owner', avatarUrl: null, level: 2 }, flag: null }] } }),
  );
  await page.reload();
  await page.keyboard.press('Shift');
  await expect(page.getByTestId('live-panel')).toContainText('Happy Owner unlocked Founder', { timeout: 30_000 });
});

test('the home page navigation links to Pricing', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
  await page.goto('/');
  const link = page.locator('header[data-map-header] nav').getByRole('link', { name: 'Pricing' });
  await expect(link).toHaveAttribute('href', '/pricing');
  await link.click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('pricing');
});
