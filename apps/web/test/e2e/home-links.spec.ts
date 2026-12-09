import { expect, test } from '@playwright/test';

/**
 * Site fixes 9 Dec 2026 (fix 2, carried over from 1, 6 and 8 Dec): the home page's server-rendered HTML links every
 * /for and /compare page, has exactly one <h1>, and no <h2> repeats it.
 */
test.skip(({ isMobile }) => !!isMobile, 'same HTML on mobile');

test('home page HTML: one h1, no h2 repeating it, crawlable links to /for and /compare', async ({ request }) => {
  const res = await request.get('/');
  expect(res.status()).toBe(200);
  const html = await res.text();
  const text = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').trim();
  const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]!));
  expect(h1s).toHaveLength(1);
  const h2s = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => text(m[1]!));
  expect(h2s).not.toContain(h1s[0]);
  expect(h2s).toContain('Who FlatMeta is for');
  expect(html).toContain('Compare: ');
  for (const href of ['/for/local-businesses', '/for/brands', '/for/creators', '/compare/google-business-profile', '/compare/linktree', '/compare/earth2']) {
    expect(html, href).toContain(`href="${href}"`);
  }
});

test('the hidden audience links show up for keyboard users', async ({ page }) => {
  await page.goto('/');
  const link = page.getByRole('navigation', { name: 'Who FlatMeta is for' }).getByRole('link', { name: 'For local businesses' });
  await expect(link).toHaveAttribute('href', '/for/local-businesses');
  await link.focus();
  await expect(link).toBeVisible();
});
