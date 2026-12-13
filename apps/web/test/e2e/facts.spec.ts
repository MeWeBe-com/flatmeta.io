import { expect, test } from '@playwright/test';

/** G15: the citable facts page, and the home page's WebSite + SearchAction JSON-LD. */
test('facts page and site search JSON-LD', async ({ page, request }) => {
  await page.goto('/about/facts');
  await expect(page.getByRole('heading', { level: 1, name: 'FlatMeta facts' })).toBeVisible();
  await expect(page.getByText('shared world map where people, businesses and brands own land').first()).toBeVisible();
  await expect(page.getByText(/Not a VR world, not an NFT/)).toBeVisible();
  // 12 Dec report fix 2: every live counter says exactly what it counts, with the date and the total plot figure.
  const numbers = page.getByRole('region', { name: 'Live numbers' });
  for (const label of ['Plots claimed by people and businesses', 'Company plots reserved', 'Countries with land', 'Registered explorers']) {
    await expect(numbers.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByTestId('facts-as-of')).toContainText(/Figures as of \d{4}-\d{2}-\d{2}, updated every hour\. Plots on the map in total \(claimed plus reserved company plots\): [\d,]+\./);
  for (const old of ['Plots owned', 'Explorers']) await expect(numbers.getByText(old, { exact: true })).toHaveCount(0);
  // 13 Dec report fix 4: company details in the body, once.
  const operator =
    'FlatMeta is made by MeWeBe Limited (company no. 13864849, registered in England and Wales), 167-169 Great Portland Street, London W1W 5PF. Contact: hello@flatmeta.io.';
  await expect(page.locator('#main').getByText(operator, { exact: true })).toHaveCount(1);
  const html = await (await request.get('/')).text();
  const blocks = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]!.replace(/\\u003c/g, '<')));
  const site = blocks.find((b) => b['@type'] === 'WebSite');
  expect(site?.potentialAction?.['@type']).toBe('SearchAction');
  expect(site.potentialAction.target.urlTemplate).toMatch(/\/explore\?q=\{search_term_string\}$/);
});
