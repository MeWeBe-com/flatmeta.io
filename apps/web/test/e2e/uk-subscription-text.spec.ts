import { expect, test } from '@playwright/test';

/** 30 Dec 2026, UK subscription contract rules (from 1 Jan 2027): a plain cancel button and the 14-day right. */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');
const S14 = 'New subscribers can cancel within 14 days of subscribing for a refund, minus what they used if they asked to start at once.';

test('the Terms and the refund policy state the 14-day cancellation right and where to cancel', async ({ request }) => {
  for (const path of ['/legal/terms', '/legal/refunds']) {
    const html = (await (await request.get(path)).text()).replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'");
    expect(html, path).toContain(S14);
    expect(html, path).toContain('Manage or cancel plan');
  }
});

test('Billing has a "Manage or cancel plan" button', async ({ page }) => {
  const email = `cancel-btn-${Date.now().toString(36)}@test.dev`;
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  await page.request.post('/api/v1/auth/verify-code', { data: { email, code: devCode } });
  await page.goto('/dashboard/billing');
  await expect(page.getByRole('button', { name: 'Manage or cancel plan' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /Manage payment methods/ })).toHaveCount(0);
});
