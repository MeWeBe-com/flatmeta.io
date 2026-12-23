import { expect, test } from '@playwright/test';

/** Y3.0 (owner: "more gamified, like the original brief"): Plot of the Day on the map and /leaderboards. */
test.skip(({ isMobile }) => !!isMobile, 'desktop run');

test('a loved plot becomes Plot of the Day: the map and /leaderboards show it', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const signIn = async (req: typeof page.request, email: string) => {
    const { devCode } = (await (await req.post('/api/v1/auth/request-code', { data: { email } })).json()) as { devCode?: string };
    test.skip(!devCode, 'needs on-screen sign-in codes');
    await req.post('/api/v1/auth/verify-code', { data: { email, code: devCode } });
  };
  const stamp = Date.now().toString(36);
  await signIn(page.request, `potd-${stamp}@test.dev`);
  const gx = 76000 + Math.floor(Math.random() * 8000);
  const gy = 90000 + Math.floor(Math.random() * 8000);
  const { plot } = (await (await page.request.post('/api/v1/plots/claim', { data: { rect: { minGx: gx, minGy: gy, maxGx: gx, maxGy: gy }, title: `Sunny Pier ${stamp}` } })).json()) as { plot: { id: string } };
  await page.request.post(`/api/v1/plots/${plot.id}/publish`);
  for (let i = 0; i < 2; i++) {
    const ctx = await browser.newContext({ ...info.project.use });
    await signIn(ctx.request, `potd-fan${i}-${stamp}@test.dev`);
    expect((await ctx.request.post(`/api/v1/plots/${plot.id}/like`)).ok()).toBeTruthy();
    await ctx.close();
  }
  // Some plot is today's pick now (ours, or one loved even more by other tests' visitors).
  // ("No pick yet" is only remembered for a minute.)
  const found: { title: string | null } = { title: null };
  await expect
    .poll(async () => {
      const r = (await (await page.request.get('/api/v1/game/plot-of-the-day')).json()) as { pick: { plot: { title: string } } | null };
      found.title = r.pick?.plot.title ?? null;
      return !!found.title;
    }, { timeout: 90_000, intervals: [2000, 5000, 10_000] })
    .toBe(true);

  // /leaderboards re-reads the pick at most once a minute.
  await expect
    .poll(async () => {
      await page.goto('/leaderboards');
      return (await page.getByTestId('leaderboards-potd').textContent().catch(() => '')) ?? '';
    }, { timeout: 90_000, intervals: [5000, 15_000, 30_000] })
    .toContain(found.title!);

  await page.addInitScript(() => localStorage.setItem('fm-tour-done', '1'));
  await page.goto('/');
  await expect(page.getByTestId('plot-of-the-day')).toContainText(found.title!, { timeout: 30_000 });
});
