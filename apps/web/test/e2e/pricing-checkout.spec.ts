import { expect, test } from '@playwright/test';

/**
 * 3 Dec 2026 live payment QA: on /pricing, a click before the session had loaded told a signed-in person to "Sign in
 * to start plus.", and signing in from that box led nowhere. Now the click waits for the session, the box names the
 * plan properly, and signing in carries on to checkout. This stack has no Stripe key: checkout is the mock.
 */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

test('a guest who picks Plus signs in from the box and goes straight on to checkout (yearly)', async ({ page }) => {
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Get Plus', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Sign in to start Plus.')).toBeVisible();
  await dialog.getByLabel('Email').fill(`pricing-${Date.now()}@test.dev`);
  await dialog.getByRole('button', { name: /email me a code/i }).click();
  const hint = dialog.getByRole('button', { name: /your code is \d{6}/ });
  test.skip(!(await hint.waitFor({ timeout: 10_000 }).then(() => true, () => false)), 'needs on-screen sign-in codes');
  await hint.click();
  await expect(page).toHaveURL(/mocksub_plus_year_/, { timeout: 20_000 });
});

test('a signed-in person who clicks at once is never asked to sign in', async ({ page }) => {
  const email = `pricing-in-${Date.now()}@test.dev`;
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  expect((await page.request.post('/api/v1/auth/verify-code', { data: { email, code: devCode } })).ok()).toBeTruthy();
  // Slow down /api/v1/me so the click lands while the session is still loading (the case the QA found).
  await page.route('**/api/v1/me', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Get Plus', exact: true }).click();
  await expect(page).toHaveURL(/mocksub_plus_year_/, { timeout: 20_000 });
  await expect(page.getByText(/Sign in to start/)).toHaveCount(0);
});
