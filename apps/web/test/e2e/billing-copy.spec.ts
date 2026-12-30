import { expect, test } from '@playwright/test';

/** 30 Dec 2026: Plus no longer gives "10% off land" (Y3.0: land is $1 a square for everyone); the Billing page said it did. */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

test('the Billing page no longer promises Plus "10% off land"', async ({ page }) => {
  const email = `billing-copy-${Date.now().toString(36)}@test.dev`;
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  await page.request.post('/api/v1/auth/verify-code', { data: { email, code: devCode } });
  await page.goto('/dashboard/billing');
  await expect(page.getByText(/designs a month/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/off land/i)).toHaveCount(0);
});
