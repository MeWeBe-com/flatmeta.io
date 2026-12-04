import { expect, test } from '@playwright/test';

/**
 * QA (4 Dec 2026): zero horizontal overflow at 1440×900, 768×1024, 390×844 and 844×390 on the main pages.
 * /marketplace overflowed 8 px at 390 px because a select grew to its longest country name.
 */
test.skip(({ isMobile }) => !!isMobile, 'sets its own viewports');

const PAGES = ['/', '/pricing', '/about', '/brands', '/explore', '/business', '/marketplace', '/leaderboards', '/legal/terms'];
const SIZES = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];

for (const size of SIZES) {
  test(`no horizontal overflow at ${size.width}x${size.height}`, async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: size, hasTouch: size.width < 1000 });
    await ctx.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
    const over: string[] = [];
    for (const path of PAGES) {
      const page = await ctx.newPage();
      await page.goto(path, { waitUntil: 'load' });
      if (path === '/') await page.keyboard.press('Shift'); // the map starts on the first interaction (QA4)
      await page.waitForTimeout(path === '/' ? 2500 : 800);
      // A long option, as the live country list has, must not widen the page either.
      if (path === '/marketplace') {
        await page.evaluate(() => {
          const s = document.querySelector('select[aria-label="Country"]');
          if (s) s.append(new Option('🇬🇸 South Georgia and the South Sandwich Islands (a very long name)', 'zz'));
        });
      }
      const px = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
      if (px > 0) over.push(`${path} +${px}px`);
      await page.close();
    }
    await ctx.close();
    expect(over).toEqual([]);
  });
}
