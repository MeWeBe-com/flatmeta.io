import { expect, test, type Page } from '@playwright/test';

/**
 * QA Wave C (3 Dec 2026): on a phone in landscape (844×390) the desktop HUD (right rail, welcome column, location
 * prompt) piled onto the bottom bar. Short screens now get the phone HUD. Checks: no sideways scroll, every
 * control on screen, no two controls on top of each other, and the Quests panel opens inside the screen.
 */
test.skip(({ isMobile }) => !!isMobile, 'sets its own landscape phone viewport');
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

async function hudProblems(page: Page) {
  return page.evaluate(() => {
    const vw = innerWidth;
    const vh = innerHeight;
    const els = [...document.querySelectorAll('button, a, [role=button], input')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.maplibregl-marker, [aria-label="Cookie notice"], [aria-label="Cookie choice"]');
    });
    const name = (e: Element) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30);
    const offscreen = els.filter((e) => { const r = e.getBoundingClientRect(); return r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1; }).map(name);
    const overlaps: string[] = [];
    for (let i = 0; i < els.length; i++)
      for (let j = i + 1; j < els.length; j++) {
        if (els[i]!.contains(els[j]!) || els[j]!.contains(els[i]!)) continue;
        const a = els[i]!.getBoundingClientRect();
        const b = els[j]!.getBoundingClientRect();
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4) overlaps.push(`${name(els[i]!)} × ${name(els[j]!)}`);
      }
    return { scroll: document.documentElement.scrollWidth > vw || document.documentElement.scrollHeight > vh, offscreen, overlaps };
  });
}

for (const path of ['/', '/?at=51.5029,-0.1206,16']) {
  test(`landscape phone ${path}: no overflow, controls on screen and apart; Quests opens inside the screen`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
    await page.goto(path);
    await page.keyboard.press('Shift'); // the map starts on the first interaction (QA4)
    await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2500); // chips, prompt and lists settle
    expect(await hudProblems(page)).toEqual({ scroll: false, offscreen: [], overlaps: [] });
    const toggle = page.getByRole('button', { name: 'Quests and live activity' });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByTestId('quests-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Quests').first()).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(390);
    expect(box.x + box.width).toBeLessThanOrEqual(844);
  });
}
