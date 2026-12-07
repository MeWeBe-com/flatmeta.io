import { expect, test } from '@playwright/test';

/**
 * 7 Dec 2026. VAT-WORDING.md: MeWeBe Limited is not VAT-registered, so pricing and Terms carry the standard sentences
 * and nothing says "plus VAT" / "excl. VAT". 0025: while the cookie notice is open it publishes its height as
 * --fm-consent-h and the phone map bar ("Claim land") sits above it. CI runs without analytics, so the notice never
 * shows here: the variable is set by hand, which is exactly what cookie-notice.tsx does.
 */
const NOT_VAT = /plus VAT|excl\.? VAT|excluding VAT|exclude VAT|before tax|ex VAT|exclude taxes/i;

test('/pricing and /legal/terms carry the standard VAT wording, never "plus VAT"', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.getByTestId('vat-note')).toHaveText('The price shown is the price you pay. MeWeBe Limited is not registered for VAT, so no VAT is added.');
  expect(await page.locator('body').innerText()).not.toMatch(NOT_VAT);
  await page.goto('/legal/terms');
  await expect(page.getByText('Prices are as shown at checkout. MeWeBe Limited is not currently registered for VAT and does not charge VAT.', { exact: false })).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(NOT_VAT);
});

test('0025: on a phone the map bar lifts above the cookie notice by its height', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
  const page = await ctx.newPage();
  await page.goto('/');
  await page.keyboard.press('Shift'); // the map starts on the first interaction (QA4)
  const claim = page.getByRole('button', { name: 'Claim land' });
  await expect(claim).toBeVisible({ timeout: 30_000 });
  const before = (await claim.boundingBox())!.y;
  await page.evaluate(() => document.documentElement.style.setProperty('--fm-consent-h', '142px'));
  await expect.poll(async () => before - (await claim.boundingBox())!.y).toBeGreaterThanOrEqual(140);
  await page.evaluate(() => document.documentElement.style.removeProperty('--fm-consent-h'));
  await expect.poll(async () => Math.abs((await claim.boundingBox())!.y - before)).toBeLessThan(2);
  await ctx.close();
});
