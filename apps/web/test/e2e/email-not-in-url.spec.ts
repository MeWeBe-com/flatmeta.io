import { expect, test, type Page } from '@playwright/test';

/**
 * 10 Dec 2026 (Aku, privacy): an email address never goes into a URL (page, API call, redirect or prefetch), because
 * URLs end up in nginx and Cloudflare logs. Records every request and navigation through the flows that take an
 * address (code sign-in, password sign-in, forgot password, admin user search) and fails on any URL holding one.
 * The API also refuses such a URL in tests (apps/api/test/url-privacy.test.ts), which covers every other e2e test.
 */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
});

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i;
function decoded(url: string) {
  let u = url;
  for (let i = 0; i < 2; i++) {
    try { u = decodeURIComponent(u.replace(/\+/g, ' ')); } catch { break; }
  }
  return u;
}
function recordUrls(page: Page) {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  page.on('framenavigated', (f) => urls.push(f.url()));
  return () => urls.filter((u) => EMAIL.test(u) || EMAIL.test(decoded(u)));
}
const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test('sign-in, password sign-in and forgot password keep the address out of every URL', async ({ page }) => {
  const leaks = recordUrls(page);
  const email = `url-${stamp()}@test.dev`;

  await page.goto('/login');
  await page.locator('#si-email').fill(email);
  await page.locator('#si-email').press('Enter');
  await expect(page.getByLabel('6-digit code')).toBeVisible({ timeout: 20_000 });

  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in with a password' }).click();
  const form = page.getByTestId('password-signin');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill('wrong password!!');
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect(form.getByText(/Email or password is wrong/)).toBeVisible({ timeout: 20_000 });

  await page.goto('/login/reset-password');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a reset link' }).click();
  await expect(page.getByTestId('reset-sent')).toBeVisible();
  await page.waitForLoadState('networkidle').catch(() => undefined);

  expect(leaks()).toEqual([]);
});

test('the map search sends a typed email address in the request body, not the URL', async ({ page }) => {
  const leaks = recordUrls(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^Search places/ }).click();
  const posted = (path: string) => page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/v1/${path}`) && (r.postData() ?? '').includes('info@example.com'));
  const both = Promise.all([posted('search'), posted('ask')]);
  await page.getByRole('dialog', { name: 'Search' }).getByRole('textbox', { name: 'Search' }).fill('who owns info@example.com?');
  await both;
  await expect(page.getByRole('region', { name: 'Ask FlatMeta answer' })).toBeVisible({ timeout: 15_000 });
  expect(leaks()).toEqual([]);
});

test('admin user search sends the address in a POST body, not the URL', async ({ page }) => {
  const { devCode } = (await (await page.request.post('/api/v1/auth/request-code', { data: { email: 'admin@flatmeta.io' } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  await page.request.post('/api/v1/auth/verify-code', { data: { email: 'admin@flatmeta.io', code: devCode } });
  const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { role: string } | null };
  test.skip(me.user?.role !== 'admin', 'the seeded admin is not admin@flatmeta.io here');

  const leaks = recordUrls(page);
  await page.goto('/admin/users');
  const search = page.waitForRequest((r) => r.url().endsWith('/admin/users/search') && r.method() === 'POST' && (r.postData() ?? '').includes('admin@flatmeta.io'));
  await page.getByPlaceholder('Email, username or name').fill('admin@flatmeta.io');
  await page.getByPlaceholder('Email, username or name').press('Enter');
  await search;
  await expect(page.getByRole('cell', { name: 'admin@flatmeta.io' })).toBeVisible();
  expect(leaks()).toEqual([]);
});
