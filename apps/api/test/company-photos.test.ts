import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis } from '../src/lib/redis.js';
import { config } from '../src/config.js';
import { setHop, type Hop } from '../src/companies/safe-fetch.js';
import { setWikimediaGap } from '../src/companies/logos.js';
import { backfillCompanyPhotos, companyArtPrompt, freeLicence, looksLikeLogo, wikidataPhoto } from '../src/companies/photos.js';
import { storeImage } from '../src/lib/storage.js';
import type { App } from '../src/app.js';
import { freeRect, getApp } from './helpers.js';

/**
 * Y3.0 (23 Dec 2026): company land gets the company's own free-licence picture (Wikidata P18 via Commons, mostly
 * its headquarters) instead of the sector pattern, credited on the plot page. Wikimedia is a fake network here.
 */
let app: App;
let photo: Buffer;
beforeAll(async () => {
  app = await getApp();
  setWikimediaGap(0);
  photo = await sharp({ create: { width: 2000, height: 1300, channels: 3, background: { r: 30, g: 90, b: 160 } } }).jpeg().toBuffer();
});
afterAll(async () => {
  setHop(null);
  config.COMPANY_LAND_PHOTOS = false;
  await app.close();
  await pool.end();
  await closeRedis();
});

const commons = (qid: string, file: string, opts: { license?: string; mime?: string; width?: number } = {}): Hop =>
  async (url) => {
    const u = url.toString();
    if (u.startsWith('https://www.wikidata.org/w/api.php') && u.includes('wbgetentities')) {
      return { status: 200, contentType: 'application/json', body: Buffer.from(JSON.stringify({ entities: { [qid]: { claims: { P18: [{ mainsnak: { datavalue: { value: file } } }] } } } })) };
    }
    if (u.startsWith('https://commons.wikimedia.org/w/api.php')) {
      const info = { thumburl: 'https://upload.wikimedia.org/thumb/hq.jpg', url: 'https://upload.wikimedia.org/hq.jpg', mime: opts.mime ?? 'image/jpeg', width: opts.width ?? 2000, descriptionurl: `https://commons.wikimedia.org/wiki/File:${file}`, extmetadata: { LicenseShortName: { value: opts.license ?? 'CC BY-SA 4.0' }, Artist: { value: '<a href="x">Jane Photographer</a>' } } };
      return { status: 200, contentType: 'application/json', body: Buffer.from(JSON.stringify({ query: { pages: { '1': { imageinfo: [info] } } } })) };
    }
    if (u.startsWith('https://upload.wikimedia.org/')) return { status: 200, contentType: 'image/jpeg', body: photo };
    return { status: 404, contentType: 'text/plain', body: Buffer.from('nope') };
  };

describe('company photos (Y3.0)', () => {
  it('accepts free licences only, and never a logo or an SVG as a cover', () => {
    for (const ok of ['CC0', 'Public domain', 'CC BY 2.0', 'CC BY-SA 4.0', 'cc-by-sa-3.0']) expect(freeLicence(ok), ok).toBe(true);
    for (const bad of ['', 'CC BY-NC 2.0', 'CC BY-ND 4.0', 'Fair use', 'All rights reserved', null]) expect(freeLicence(bad), String(bad)).toBe(false);
    expect(looksLikeLogo('Snap-on logo.svg')).toBe(true);
    expect(looksLikeLogo('Acme_Logo.png')).toBe(true);
    expect(looksLikeLogo('Telus Headquarters.jpg')).toBe(false);
  });

  it('finds the company photo through Commons, cropped to a wide cover, with author and licence', async () => {
    setHop(commons('Q100', 'Telus Headquarters.jpg'));
    const p = await wikidataPhoto('Q100');
    expect(p).toMatchObject({ file: 'Telus Headquarters.jpg', license: 'CC BY-SA 4.0', author: 'Jane Photographer', sourceUrl: expect.stringContaining('commons.wikimedia.org/wiki/File:') });
    const meta = await sharp(p!.jpg).metadata();
    expect([meta.width, meta.height]).toEqual([1536, 1024]);
    setHop(commons('Q101', 'Acme.jpg', { license: 'CC BY-NC 2.0' }));
    expect(await wikidataPhoto('Q101')).toBeNull(); // not free
    setHop(commons('Q102', 'Acme logo.png'));
    expect(await wikidataPhoto('Q102')).toBeNull(); // a logo
    setHop(commons('Q103', 'Tiny.jpg', { width: 300 }));
    expect(await wikidataPhoto('Q103')).toBeNull(); // too small for a cover
    setHop(null);
  });

  it('backfill: dry run changes nothing; apply puts the photo on reserved plots with a procedural cover, credited', async () => {
    config.COMPANY_LAND_PHOTOS = true;
    setHop(commons('Q4242', 'Northwind Tower.jpg'));
    const rect = freeRect();
    const procedural = await storeImage(await sharp({ create: { width: 800, height: 500, channels: 3, background: '#123' } }).png().toBuffer(), { source: 'procedural', folder: 'showcase' });
    const slug = `northwind-${Date.now().toString(36)}`;
    const [plot] = await db
      .insert(schema.plots)
      .values({ slug, title: 'Northwind', kind: 'showcase', status: 'showcase', // as showcase/generator.ts stores them
        ...rect, cellCount: 1, centerLat: 10, centerLng: -40, tier: 'O', countryCode: 'ZW', coverImageUrl: procedural.url, showcase: { brand: 'Northwind', website: 'https://northwind.example', sector: 'Finance', kind: 'company', city: 'Harare', useCase: '', highlights: [], imagePrompt: 'Generic finance scene for a FlatMeta plot: a calm marble hall. No text, no logos, no brand marks.', palette: [], motif: 'column', approved: true, source: 'wikidata', sourceId: 'Q4242' } })
      .returning();
    // Like most plots on live: a curated company (no 'source'), with only the Wikidata id the logo backfill stored, and
    // a taken-down one (status hidden) that must be left alone.
    const base = (title: string, extra: Record<string, unknown>) => ({ slug: `${title.toLowerCase()}-${Date.now().toString(36)}`, title, kind: 'showcase', ...freeRect(), cellCount: 1, centerLat: 10, centerLng: -40, tier: 'O', countryCode: 'ZW', coverImageUrl: procedural.url, showcase: { brand: title, website: `https://${title.toLowerCase()}.example`, sector: 'Retail', kind: 'company', city: 'Harare', useCase: '', highlights: [], imagePrompt: '', palette: [], motif: 'bag', approved: true, ...extra } });
    const [curated] = await db.insert(schema.plots).values({ ...base('Contoso', { wikidataId: 'Q4242' }), status: 'showcase' } as typeof schema.plots.$inferInsert).returning();
    const [takenDown] = await db.insert(schema.plots).values({ ...base('Fabrikam', { source: 'wikidata', sourceId: 'Q4242' }), status: 'hidden' } as typeof schema.plots.$inferInsert).returning();
    const dry = await backfillCompanyPhotos({ apply: false, country: 'ZW' });
    expect(dry.checked).toBe(2); // the two reserved ones; the taken-down plot isn't touched
    expect(dry.photo).toBe(2);
    expect((await db.select().from(schema.plots).where(eq(schema.plots.id, plot!.id)))[0]!.coverImageUrl).toBe(procedural.url);

    const done = await backfillCompanyPhotos({ apply: true, country: 'ZW' });
    expect(done.photo).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(schema.plots).where(eq(schema.plots.id, plot!.id));
    expect(after!.coverImageUrl).not.toBe(procedural.url);
    expect(after!.showcase?.photo).toMatchObject({ source: 'commons', license: 'CC BY-SA 4.0', author: 'Jane Photographer', file: 'Northwind Tower.jpg' });
    const [m] = await db.select({ source: schema.media.source }).from(schema.media).where(eq(schema.media.url, after!.coverImageUrl!));
    expect(m!.source).toBe('commons');
    // The plot page gets the credit (author, licence, file page), as CC BY requires.
    const view = JSON.parse((await app.inject({ url: `/v1/plots/${slug}` })).body);
    expect(view.plot.showcase.photo).toMatchObject({ license: 'CC BY-SA 4.0', author: 'Jane Photographer', sourceUrl: expect.stringContaining('Northwind') });
    expect((await db.select().from(schema.plots).where(eq(schema.plots.id, curated!.id)))[0]!.showcase?.photo).toMatchObject({ file: 'Northwind Tower.jpg' });
    expect((await db.select().from(schema.plots).where(eq(schema.plots.id, takenDown!.id)))[0]!.coverImageUrl).toBe(procedural.url);
    // A second run leaves it alone; a cover someone chose is never replaced.
    expect((await backfillCompanyPhotos({ apply: true, country: 'ZW' })).photo).toBe(0);
    setHop(null);
    // The e2e stack shares this database: made-up companies must not show up on its /brands.
    await db.delete(schema.plots).where(inArray(schema.plots.id, [plot!.id, curated!.id, takenDown!.id]));
  });

  it('the Google Flow prompt is specific to the company and its city, and asks for no logos or text', () => {
    const prompt = companyArtPrompt({ title: 'Northwind', showcase: { brand: 'Northwind', sector: 'Finance', city: 'Harare', imagePrompt: 'Generic finance scene for a FlatMeta plot: a calm marble hall with columns. No text, no logos, no brand marks.' } });
    expect(prompt).toContain("Northwind's headquarters in Harare");
    expect(prompt).toContain('finance company');
    expect(prompt).toContain('a calm marble hall with columns');
    expect(prompt).toMatch(/no logos/i);
  });
});
