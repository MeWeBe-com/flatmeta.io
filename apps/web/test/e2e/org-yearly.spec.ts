import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * 2 Dec 2026 (Aku's payment QA): /pricing opens on Yearly, but a first-time organisation lost that choice on the way
 * through set-up and could only buy monthly. The organisation card now follows ?interval=year from /pricing.
 * This stack has no Stripe key, so checkout is the mock, whose URL names the plan and the period.
 */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

async function signIn(req: APIRequestContext, email: string) {
  const { devCode } = (await (await req.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
  test.skip(!devCode, 'needs on-screen sign-in codes');
  expect((await req.post('/api/v1/auth/verify-code', { data: { email, code: devCode } })).ok()).toBeTruthy();
}

test('an organisation coming from Yearly on /pricing buys Business yearly; without it, monthly', async ({ page }) => {
  await signIn(page.request, `yearly-${Date.now()}@test.dev`);
  const created = await page.request.post('/api/v1/orgs', { data: { name: `Yearly Co ${Date.now()}`, kind: 'business' } });
  expect(created.ok()).toBeTruthy();

  await page.goto('/dashboard/orgs?interval=year');
  const yearly = page.getByRole('button', { name: /Business · \$290\/yr/ });
  await expect(yearly).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /Brand · \$2,490\/yr/ })).toBeVisible();
  await yearly.click();
  await expect(page).toHaveURL(/mocksub_business_year_/, { timeout: 20_000 });

  await page.goto('/dashboard/orgs');
  const monthly = page.getByRole('button', { name: /Business · \$29\/mo/ });
  await expect(monthly).toBeVisible({ timeout: 20_000 });
  await monthly.click();
  await expect(page).toHaveURL(/mocksub_business_month_/, { timeout: 20_000 });
});
