import { expect, test } from '@playwright/test';

/**
 * 2 Dec 2026: right-click the map for "Move to" (a teleport), right-click my own character on desktop, and a
 * ~500 ms long-press on a character on touch screens. Multiplayer menus are in social-live.spec.ts.
 */
const AT = '/?at=51.5029,-0.1206,16'; // London, Land level: characters are shown

async function openMap(page: import('@playwright/test').Page) {
  await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
  await page.goto(AT);
  await page.keyboard.press('Shift'); // the map starts on the first interaction (QA4)
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible({ timeout: 30_000 });
  const me = page.locator('.fm-avatar-me');
  await expect(me).toBeVisible({ timeout: 30_000 });
  return me;
}

test('desktop: right-click a spot, "Move to" teleports my character there', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'right-click is the desktop gesture');
  const me = await openMap(page);
  const before = Number(await me.getAttribute('data-lng'));
  // A point right of my character where the map itself is on top (not a HUD panel).
  const meBox = (await me.boundingBox())!;
  const spot = await page.evaluate(([mx, my]) => {
    for (let dx = 80; dx < 400; dx += 20)
      for (const dy of [0, 40, -40, 80, -80]) {
        const x = mx + dx;
        const y = my + dy;
        if (document.elementFromPoint(x, y)?.classList.contains('maplibregl-canvas')) return { x, y };
      }
    return null;
  }, [meBox.x + meBox.width / 2, meBox.y + meBox.height / 2]);
  expect(spot, 'a free map spot right of my character').not.toBeNull();
  await page.mouse.click(spot!.x, spot!.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'This spot' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Move to' }).click();
  await expect(menu).toBeHidden();
  // The spot is right of where I stood, so my longitude grew (an instant jump, not a walk).
  await expect.poll(async () => Number(await me.getAttribute('data-lng')), { timeout: 3000 }).toBeGreaterThan(before);
});

test('desktop: right-click my own character opens my menu', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'right-click is the desktop gesture');
  const me = await openMap(page);
  await me.locator('.fm-face').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'You' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Center on me' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('touch: a ~500 ms long-press on my character opens my menu; a short tap does not', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'long-press is the touch gesture');
  const me = await openMap(page);
  const face = me.locator('.fm-face');
  const b = (await face.boundingBox())!;
  const at = { clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, pointerType: 'touch', isPrimary: true, bubbles: true };
  // A short tap: no menu.
  await face.dispatchEvent('pointerdown', at);
  await page.waitForTimeout(150);
  await face.dispatchEvent('pointerup', at);
  await page.waitForTimeout(600);
  await expect(page.getByRole('menu')).toHaveCount(0);
  // A long-press: the menu opens while the finger is still down.
  await face.dispatchEvent('pointerdown', at);
  await page.waitForTimeout(650);
  const menu = page.getByRole('menu', { name: 'You' });
  await expect(menu).toBeVisible();
  await face.dispatchEvent('pointerup', at);
  await expect(menu).toBeVisible(); // lifting the finger does not close it
  await expect(menu.getByRole('menuitem', { name: 'Center on me' })).toBeVisible();
});
