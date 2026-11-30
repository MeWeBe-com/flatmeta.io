import { expect, test } from '@playwright/test';

/**
 * 30 Nov 2026: production had Google sign-in configured in the API but no "Continue with Google" button, because
 * the web app only looked at NEXT_PUBLIC_GOOGLE_AUTH, built in. The sign-in box now follows the API's runtime answer
 * (/api/v1/features → googleAuth), so these tests set that answer and check both ways, on /login and in the popup.
 */
const withGoogle = (on: boolean) => async ({ page }: { page: import('@playwright/test').Page }) => {
  await page.route('**/api/v1/features', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), googleAuth: on } });
  });
};

test('/login: "Continue with Google" shows when the API has Google sign-in, and starts it from this page', async ({ page }) => {
  await withGoogle(true)({ page });
  await page.goto('/login');
  const dialog = page.getByRole('dialog');
  const google = dialog.getByRole('link', { name: 'Continue with Google' });
  await expect(google).toBeVisible({ timeout: 20_000 });
  await expect(google).toHaveAttribute('href', /^\/api\/v1\/auth\/google\?next=%2Flogin/);
  await expect(dialog.getByRole('button', { name: /email me a code/i })).toBeVisible();
});

test('the sign-in popup on the map shows it too', async ({ page }) => {
  await withGoogle(true)({ page });
  await page.goto('/');
  await page.keyboard.press('Shift'); // the map starts on the first interaction (QA4)
  await page.getByRole('button', { name: 'Claim land', exact: true }).first().waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: /^sign in$/i }).first().click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Continue with Google' })).toBeVisible();
});

test('no Google button when the API has it off', async ({ page }) => {
  await withGoogle(false)({ page });
  await page.goto('/login');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /email me a code/i })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1000); // the runtime answer has arrived
  await expect(dialog.getByRole('link', { name: 'Continue with Google' })).toHaveCount(0);
});
