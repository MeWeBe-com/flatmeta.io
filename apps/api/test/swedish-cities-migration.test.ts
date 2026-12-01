import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis } from '../src/lib/redis.js';
import type { App } from '../src/app.js';
import { freeRect, getApp, login } from './helpers.js';

/** 1 Dec 2026: migration 0015 fixes four Swedish company plots labelled "Copenhagen" (Lund, and Landskrona). */
let app: App;
beforeAll(async () => {
  app = await getApp();
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await closeRedis();
});
const SQL = readFileSync(new URL('../db/migrations/0015_swedish_company_cities.sql', import.meta.url), 'utf8');

async function companyPlot(slug: string, name: string, countryCode: string, city: string) {
  const owner = await login();
  const plot = JSON.parse((await app.inject({ method: 'POST', url: '/v1/plots/claim', headers: owner.headers, payload: { rect: freeRect() } })).body).plot;
  const descriptionMd = `**Reserved for ${name}, not affiliated with FlatMeta.**\n\nWelcome to the land reserved for ${name} on FlatMeta, next to its headquarters in ${city}. Visitors walk past it.`;
  await db
    .update(schema.plots)
    .set({ kind: 'showcase', status: 'showcase', ownerUserId: null, slug, title: name, countryCode, descriptionMd, showcase: { brand: name, website: 'https://example.com', sector: 'Retail', kind: 'company', city, useCase: 'x', highlights: [], imagePrompt: 'x', palette: ['#000000', '#111111', '#222222'], motif: 'star', approved: true } })
    .where(eq(schema.plots.id, plot.id));
}

describe('migration 0015: Swedish company plots get their Swedish city', () => {
  it('sets Lund / Landskrona in the city and the description, touches nothing else, and is safe to run twice', async () => {
    await companyPlot('alfa-laval', 'Alfa Laval', 'SE', 'Copenhagen');
    await companyPlot('axis-communications', 'Axis Communications', 'SE', 'Copenhagen');
    await companyPlot('doro', 'Doro', 'SE', 'Copenhagen');
    await companyPlot('oatly-ab', 'Oatly AB', 'SE', 'Copenhagen');
    await companyPlot('copenhagen-control-dk', 'Real Danish Co', 'DK', 'Copenhagen');
    await pool.query(SQL);
    await pool.query(SQL); // a second run changes nothing
    const rows = await db
      .select({ slug: schema.plots.slug, city: schema.plots.showcase, md: schema.plots.descriptionMd })
      .from(schema.plots)
      .where(inArray(schema.plots.slug, ['alfa-laval', 'axis-communications', 'doro', 'oatly-ab', 'copenhagen-control-dk']));
    const by = Object.fromEntries(rows.map((r) => [r.slug, { city: (r.city as { city: string }).city, md: r.md! }]));
    for (const s of ['alfa-laval', 'axis-communications', 'doro']) {
      expect(by[s]!.city).toBe('Lund');
      expect(by[s]!.md).toContain('next to its headquarters in Lund.');
    }
    expect(by['oatly-ab']!.city).toBe('Landskrona');
    expect(by['oatly-ab']!.md).toContain('next to its headquarters in Landskrona.');
    for (const s of Object.keys(by).filter((k) => k !== 'copenhagen-control-dk')) expect(by[s]!.md).not.toContain('Copenhagen');
    expect(by['copenhagen-control-dk']).toMatchObject({ city: 'Copenhagen' });
    expect(by['copenhagen-control-dk']!.md).toContain('headquarters in Copenhagen');
    // The page shows it: the public plot view's city and rendered description.
    const view = JSON.parse((await app.inject({ url: '/v1/plots/oatly-ab' })).body).plot;
    expect(view.showcase.city).toBe('Landskrona');
    expect(view.descriptionHtml).toContain('headquarters in Landskrona');
  });
});
