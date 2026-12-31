import { expect, test } from '@playwright/test';

/** UK subscription contract rules (from 1 Jan 2027), Aku's wording of 31 Dec 2026: the key terms before payment. */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');
const S14 = 'New subscribers can cancel within 14 days of the start for a full refund, and yearly subscribers again within 14 days of each yearly renewal.';
const YEARLY = '$48 every year (the same as $4 a month). Renews automatically each year until you cancel. The least you will pay is $48. Cancel online any time in Settings > Plan and billing (Manage or cancel plan). You have 14 days from the start, and again after each yearly renewal, to cancel for a full refund. We email you twice before each renewal.';
const MONTHLY = '$5 every month. Renews automatically each month until you cancel. Cancel online any time. You have 14 days to cancel for a full refund. We remind you about every six months.';

test('the Terms and the refund policy state the 14-day cancellation right and where to cancel', async ({ request }) => {
  for (const path of ['/legal/terms', '/legal/refunds']) {
    const html = (await (await request.get(path)).text()).replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'");
    expect(html, path).toContain(S14);
    expect(html, path).toContain('Settings → Plan and billing → Manage or cancel plan');
  }
});

test('/pricing shows the Plus terms for the period chosen, before the Get button', async ({ page }) => {
  await page.goto('/pricing');
  const plus = page.locator('#plus');
  if (await plus.getByText(/isn’t open yet/).isVisible()) return; // a build with payments off: nothing to buy
  await expect(plus.getByTestId('plan-terms')).toHaveText(YEARLY);
  await page.getByRole('button', { name: 'Monthly', exact: true }).click();
  await expect(plus.getByTestId('plan-terms')).toHaveText(MONTHLY);
});

test('Settings links to Plan and billing, which has a "Manage or cancel plan" button', async ({ page }) => {
  const email = `cancel-btn-${Date.now().toString(36)}@test.dev`;
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  await page.request.post('/api/v1/auth/verify-code', { data: { email, code: devCode } });
  await page.goto('/dashboard/settings');
  await page.getByRole('region', { name: 'Plan and billing' }).getByRole('link', { name: 'Manage or cancel plan' }).click();
  await expect(page).toHaveURL(/\/dashboard\/billing$/);
  await expect(page.getByRole('heading', { name: 'Plan and billing' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Manage or cancel plan' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /Manage payment methods/ })).toHaveCount(0);
});
