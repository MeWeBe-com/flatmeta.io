import { expect, test, type Page } from '@playwright/test';

/**
 * 3 Dec 2026 email audit: password sign-in, "Forgot password?", the reset and confirm-email pages, and Settings →
 * Email address. Emailed links themselves are covered by the API tests (account-email.test.ts).
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
});
const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function code(page: Page, email: string) {
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs the dev-mode sign-in code (no SMTP)');
  return devCode!;
}

test('forgot password: the same answer for any address; a bad link says so and leaves the address bar clean', async ({ page }) => {
  await page.goto('/login/reset-password');
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email').fill(`nobody-${stamp()}@test.dev`);
  await page.getByRole('button', { name: 'Email me a reset link' }).click();
  await expect(page.getByTestId('reset-sent')).toContainText('If an account uses that address');

  await page.goto('/login/reset-password?token=not-a-real-token-1234567890');
  await expect(page).toHaveURL(/\/login\/reset-password$/); // the token is removed from the URL at once
  await page.getByLabel('New password', { exact: true }).fill('a brand new password');
  await page.getByLabel('New password again').fill('a brand new password');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText(/wrong, used or expired/)).toBeVisible();
  const robots = await page.request.get('/login/reset-password');
  expect(robots.headers()['x-robots-tag'] ?? '').toMatch(/noindex/);
});

test('confirm-email needs a press of the button (mail scanners can’t use the link up), and a bad link says so', async ({ page }) => {
  await page.goto('/login/confirm-email?token=not-a-real-token-1234567890');
  await expect(page).toHaveURL(/\/login\/confirm-email$/);
  const confirm = page.getByRole('button', { name: 'Confirm my new email address' });
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect(page.getByText(/wrong, used or expired/)).toBeVisible();
});

test('password sign-in from the dialog, with a "Forgot password?" link', async ({ page }) => {
  const email = `pw-${stamp()}@test.dev`;
  const c = await code(page, email);
  expect((await page.request.post('/api/v1/auth/verify-code', { data: { email, code: c } })).ok()).toBeTruthy();
  const c2 = await code(page, email);
  expect((await page.request.put('/api/v1/me/password', { data: { password: 'correct horse battery', code: c2 } })).ok()).toBeTruthy();
  await page.request.post('/api/v1/auth/logout', { data: {} });

  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in with a password' }).click();
  const form = page.getByTestId('password-signin');
  await expect(form.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/login/reset-password');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill('wrong password!!');
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect(form.getByText(/Email or password is wrong/)).toBeVisible({ timeout: 20_000 }); // password hashing is slow on purpose
  await form.getByLabel('Password').fill('correct horse battery');
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await page.waitForLoadState('networkidle').catch(() => undefined);

  // Settings → Email address: asks for the current password, then says to check the new inbox.
  await page.goto('/dashboard/settings');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  const card = page.getByTestId('email-card');
  const newEmail = `new-${stamp()}@test.dev`;
  // Fill until the values stick: typing before the page hydrates is wiped by the first render (slow CI).
  await expect(async () => {
    await card.getByLabel('New email address').fill(newEmail);
    await card.getByLabel('Current password').fill('correct horse battery');
    await expect(card.getByLabel('New email address')).toHaveValue(newEmail, { timeout: 1000 });
    await expect(card.getByRole('button', { name: 'Send the confirmation link' })).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  await card.getByRole('button', { name: 'Send the confirmation link' }).click();
  await expect(card.getByRole('status')).toContainText('Check the new inbox', { timeout: 30_000 });
});
