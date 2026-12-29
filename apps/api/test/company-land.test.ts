import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis, key, redis } from '../src/lib/redis.js';
import { config } from '../src/config.js';
import { parseCompanies } from '../src/companies/wikidata.js';
import { artFor, processCountry, rotation, runCompanyLand } from '../src/companies/land.js';
import { setTxtResolver } from '../src/services/dns-verify.js';
import { takedownSla } from '../src/jobs/maintenance.js';
import { slugify } from '../src/lib/slug.js';
import { citySlug } from '../src/companies/cities.js';
import { SITEMAP_VERSION_KEY } from '../src/lib/indexing.js';
import type { App } from '../src/app.js';
import { getApp, login } from './helpers.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/wikidata-ca.json', import.meta.url), 'utf8'));
const fakeFetch = (async () => new Response(JSON.stringify(FIXTURE), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
const facts = parseCompanies(FIXTURE);

let app: App;
beforeAll(async () => {
  app = await getApp();
  // The test database is kept between runs: start from a clean slate for the fixture's companies.
  await db.delete(schema.companySources).where(inArray(schema.companySources.sourceId, facts.map((f) => f.sourceId)));
  await db.delete(schema.plots).where(inArray(schema.plots.slug, facts.map((f) => slugify(f.name))));
});
afterAll(async () => {
  setTxtResolver(null);
  await app.close();
  await pool.end();
  await closeRedis();
});
const json = (res: { body: string }) => JSON.parse(res.body);

describe('company land covers the whole world (Y3.0)', () => {
  it('rotates through every country on the map by default; a list still limits it', async () => {
    const prev = config.COMPANY_LAND_COUNTRIES;
    try {
      expect(prev).toBe('all');
      const all = await rotation();
      expect(all.length).toBeGreaterThan(150); // every continent, not 50 hand-picked countries
      for (const cc of ['PK', 'BD', 'MA', 'GH', 'KZ', 'UA', 'QA', 'VE']) expect(all, cc).toContain(cc);
      config.COMPANY_LAND_COUNTRIES = 'GB,fr';
      expect(await rotation()).toEqual(['GB', 'FR']);
    } finally {
      config.COMPANY_LAND_COUNTRIES = prev;
    }
  });
});

describe('company land from Wikidata (G12)', () => {
  it('parses one fact per company, preferring address-level headquarters coordinates', () => {
    const ids = facts.map((f) => f.sourceId);
    expect(new Set(ids).size).toBe(ids.length);
    const fedex = facts.find((f) => f.name === 'FedEx')!;
    expect(fedex.precision).toBe('address');
    expect(facts.find((f) => f.name === 'Air Canada')!).toMatchObject({ precision: 'city', website: expect.stringMatching(/^https:/) });
    expect(facts[0]!.popularity).toBeGreaterThanOrEqual(facts.at(-1)!.popularity);
    expect(artFor('financial services').sector).toBe('Finance');
    expect(artFor('air transport').motif).toBe('wing');
    expect(artFor(null).sector).toBe('Business');
  });

  it('creates labelled, generic, sourced plots near the HQ; skips HQs abroad (handed to that country); hidden until checked', async () => {
    const run = await processCountry('CA', 5, { fetcher: fakeFetch });
    expect(run.created, JSON.stringify(run.skipped)).toHaveLength(5);
    expect(run.created).not.toContain('FedEx'); // Memphis
    expect(run.skipped.find((s) => s.name === 'FedEx')?.reason).toBe('headquarters in US');
    const [fedex] = await db.select().from(schema.companySources).where(eq(schema.companySources.sourceId, facts.find((f) => f.name === 'FedEx')!.sourceId));
    expect(fedex).toMatchObject({ queriedCountry: 'US', status: 'new', license: 'CC0-1.0' });

    const plots = await db.select().from(schema.plots).where(inArray(schema.plots.slug, run.created.map((n) => slugify(n))));
    expect(plots, JSON.stringify(run)).toHaveLength(5);
    for (const p of plots) {
      expect(p.kind).toBe('showcase');
      expect(p.countryCode).toBe('CA');
      expect(p.tagline).toBe(`Reserved for ${p.title}, not affiliated with FlatMeta`);
      expect(p.descriptionMd).toContain('Welcome hall');
      expect(p.descriptionMd).toContain('Showroom');
      expect(p.descriptionMd).toMatch(/wikidata\.org\/wiki\/Q\d+/);
      expect(p.cta).toMatchObject({ label: 'Claim this land', url: expect.stringContaining(`/claim/${p.slug}`) });
      expect(p.showcase).toMatchObject({ source: 'wikidata', license: 'CC0-1.0', approved: true, sourceUrl: expect.stringMatching(/^https:\/\/www\.wikidata\.org\/wiki\/Q/) });
      expect(p.coverImageUrl).toBeTruthy(); // procedural, generic artwork: never a fetched logo
      expect(p.coverImageUrl).not.toMatch(/wikimedia|wikidata|logo/i);
    }
    // Auto-verified only because they sit on their Wikidata HQ point.
    expect(run.verified).toBe(5);
    const rows = await db.select().from(schema.companySources).where(and(eq(schema.companySources.queriedCountry, 'CA'), eq(schema.companySources.status, 'created')));
    expect(rows.length).toBeGreaterThanOrEqual(5);

    // A second run does not create duplicates.
    const again = await processCountry('CA', 2, { fetcher: fakeFetch });
    expect(again.created.filter((n) => run.created.includes(n))).toHaveLength(0);
  });

  it('only shows them once the location check passes, and lists them in the brands directory', async () => {
    const prev = config.SHOWCASE_REQUIRE_LOCATION_CHECK;
    config.SHOWCASE_REQUIRE_LOCATION_CHECK = 'true';
    try {
      const prevAuto = config.COMPANY_LAND_AUTO_VERIFY;
      config.COMPANY_LAND_AUTO_VERIFY = false;
      const run = await processCountry('CA', 1, { fetcher: fakeFetch });
      config.COMPANY_LAND_AUTO_VERIFY = prevAuto;
      const name = run.created[0]!;
      const listed = async () => (json(await app.inject({ url: `/v1/brands?country=CA&q=${encodeURIComponent(name)}` })).brands as { title: string }[]).some((b) => b.title === name);
      expect(await listed()).toBe(false); // hidden: not checked yet
      await db.update(schema.plots).set({ showcase: { ...(await db.select().from(schema.plots).where(eq(schema.plots.slug, slugify(name))))[0]!.showcase!, locationVerified: true } }).where(eq(schema.plots.slug, slugify(name)));
      expect(await listed()).toBe(true);
      const dir = json(await app.inject({ url: '/v1/brands' }));
      expect(dir.countries.find((c: { code: string }) => c.code === 'CA')?.count).toBeGreaterThan(0);
      expect(json(await app.inject({ url: '/v1/sitemap' })).brandCountries).toContain('CA');
    } finally {
      config.SHOWCASE_REQUIRE_LOCATION_CHECK = prev;
    }
  });

  it('/brands/city/<slug>: cities with three or more companies, grouped by name; ?city= lists them; sitemap has the slug', async () => {
    const listed = json(await app.inject({ url: '/v1/brands?country=CA' })).brands as { slug: string }[];
    expect(listed.length).toBeGreaterThanOrEqual(3);
    const name = `Zzorich ${Date.now().toString(36)}`; // unique per run (the test database is kept between runs)
    const slug = citySlug(name);
    expect(slug).toMatch(/^zzorich-[a-z0-9]+$/);
    const setCity = async (plotSlug: string, city: string) => {
      const [p] = await db.select().from(schema.plots).where(eq(schema.plots.slug, plotSlug));
      await db.update(schema.plots).set({ showcase: { ...p!.showcase!, city } }).where(eq(schema.plots.id, p!.id));
    };
    const picked = listed.slice(0, 3).map((b) => b.slug);
    // Spelled three ways: trimmed and case-insensitive, it is one city.
    await setCity(picked[0]!, name);
    await setCity(picked[1]!, ` ${name.toUpperCase()} `);
    await setCity(picked[2]!, name);
    const cities = json(await app.inject({ url: '/v1/brands/cities' })).cities as { slug: string; name: string; count: number; countries: string[] }[];
    expect(cities.find((c) => c.slug === slug)).toEqual({ slug, name, count: 3, countries: ['CA'] });
    expect(cities.every((c) => c.count >= 3)).toBe(true);
    const inCity = json(await app.inject({ url: `/v1/brands?city=${encodeURIComponent(` ${name.toLowerCase()} `)}` })).brands as { slug: string }[];
    expect(inCity.map((b) => b.slug).sort()).toEqual([...picked].sort());
    await redis.incr(SITEMAP_VERSION_KEY()); // the feed is cached; a direct database edit doesn't drop it
    const feed = json(await app.inject({ url: '/v1/sitemap' }));
    expect(feed.brandCities).toContain(slug);
    expect(feed.lastmod.brandCities[slug]).toMatch(/^\d{4}-/);
    // A featured city lists only plots in its own country: Canadian plots labelled "Copenhagen" (DK) are left out,
    // the way Malmö and Lund firms were labelled Copenhagen by the 40 km nearest-city rule.
    for (const s of picked) await setCity(s, 'Copenhagen');
    const cph = json(await app.inject({ url: '/v1/brands?city=Copenhagen' })).brands as { slug: string }[];
    expect(cph.some((b) => picked.includes(b.slug))).toBe(false);
    for (const s of picked) await setCity(s, name);
    // Two companies are not enough for a page.
    await setCity(picked[2]!, 'Elsewhere');
    expect((json(await app.inject({ url: '/v1/brands/cities' })).cities as { slug: string }[]).some((c) => c.slug === slug)).toBe(false);
    expect((await app.inject({ url: `/v1/brands?city=${'x'.repeat(81)}` })).statusCode).toBe(400);
  });

  it('30 Dec: a second run accounts for every fetched company, and the worldwide rotation runs even though first countries never reach 50', async () => {
    // Realistic Wikidata rows for a rotation country (Portugal): public companies with HQ coordinates in Lisbon/Porto.
    const b = (q: string, name: string, site: string, lat: number, lng: number, links: number, industry: string) => ({
      item: { type: 'uri', value: `http://www.wikidata.org/entity/${q}` },
      name: { 'xml:lang': 'en', type: 'literal', value: name },
      website: { type: 'uri', value: site },
      hqName: { 'xml:lang': 'en', type: 'literal', value: lat > 40 ? 'Porto' : 'Lisbon' },
      hqCoord: { datatype: 'http://www.opengis.net/ont/geosparql#wktLiteral', type: 'literal', value: `Point(${lng} ${lat})` },
      industryName: { 'xml:lang': 'en', type: 'literal', value: industry },
      sitelinks: { datatype: 'http://www.w3.org/2001/XMLSchema#integer', type: 'literal', value: String(links) },
    });
    const stamp = Date.now().toString(36);
    const PT = { results: { bindings: [
      b(`Q98${stamp.length}001`, `Lusitania Telecom ${stamp}`, `https://lusitania-${stamp}.pt`, 38.7369, -9.1427, 31, 'telecommunications'),
      b(`Q98${stamp.length}002`, `Tejo Energia ${stamp}`, `https://tejo-${stamp}.pt`, 38.7223, -9.1393, 22, 'electric utility'),
      b(`Q98${stamp.length}003`, `Douro Banco ${stamp}`, `https://douro-${stamp}.pt`, 41.1579, -8.6291, 14, 'banking'),
    ] } };
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      const q = decodeURIComponent(String(url));
      asked.push(q);
      const body = q.includes('wdt:P297 "CA"') ? FIXTURE : q.includes('wdt:P297 "PT"') ? PT : { results: { bindings: [] } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    // 1. A country already worked through (the CA fixture ran above): nothing new, but nothing silently dropped either.
    const again = await processCountry('CA', 50, { fetcher });
    const accounted = new Set([...again.created, ...again.skipped.map((x) => x.name)]);
    expect(accounted.size, JSON.stringify(again.skipped.slice(0, 5))).toBeGreaterThanOrEqual(again.fetched);
    expect(again.skipped.some((x) => /already has land/.test(x.reason))).toBe(true);
    expect(again.skipped.some((x) => /^headquarters in US/.test(x.reason))).toBe(true); // FedEx waits in the US queue
    // It looked deeper (5+ and 2+ Wikipedia articles) before giving up on the country.
    expect(asked.some((q) => q.includes('?sitelinks >= 5'))).toBe(true);
    expect(asked.some((q) => q.includes('?sitelinks >= 2'))).toBe(true);

    // 2. The daily job with live defaults: CA can't reach 50, which used to block the worldwide rotation for good.
    const prev = { first: config.COMPANY_LAND_FIRST_COUNTRIES, all: config.COMPANY_LAND_COUNTRIES, perDay: config.COMPANY_LAND_PER_DAY, logos: config.COMPANY_LAND_LOGOS };
    try {
      Object.assign(config, { COMPANY_LAND_FIRST_COUNTRIES: 'CA', COMPANY_LAND_COUNTRIES: 'PT', COMPANY_LAND_PER_DAY: 40, COMPANY_LAND_LOGOS: false });
      await redis.del(key('company-land', 'dry', 'CA'));
      const day = await runCompanyLand({ force: true, fetcher, maxCountries: 1 });
      const pt = (day.runs ?? []).find((r) => r.country === 'PT');
      expect(pt, JSON.stringify(day)).toBeTruthy();
      expect(pt!.created.sort()).toEqual([`Douro Banco ${stamp}`, `Lusitania Telecom ${stamp}`, `Tejo Energia ${stamp}`].sort());
      expect(day.created).toBeGreaterThanOrEqual(3);
      // CA ran dry: it is left alone for a week instead of being asked again every day.
      expect(await redis.exists(key('company-land', 'dry', 'CA'))).toBe(1);
      const next = await runCompanyLand({ force: true, fetcher, maxCountries: 1 });
      expect((next.runs ?? []).some((r) => r.country === 'CA')).toBe(false);
    } finally {
      Object.assign(config, { COMPANY_LAND_FIRST_COUNTRIES: prev.first, COMPANY_LAND_COUNTRIES: prev.all, COMPANY_LAND_PER_DAY: prev.perDay, COMPANY_LAND_LOGOS: prev.logos });
      await redis.del(key('company-land', 'dry', 'CA'));
      // The e2e stack shares this database: remove the made-up Portuguese companies.
      await db.delete(schema.plots).where(inArray(schema.plots.slug, [`Lusitania Telecom ${stamp}`, `Tejo Energia ${stamp}`, `Douro Banco ${stamp}`].map((n) => slugify(n))));
    }
  });

  it('the daily job is off in tests unless forced, and the admin trigger is admins-only and dry by default', async () => {
    expect(await runCompanyLand()).toMatchObject({ skipped: expect.stringMatching(/disabled/) });
    const user = await login();
    expect((await app.inject({ method: 'POST', url: '/v1/admin/company-land/run', headers: user.headers, payload: { country: 'CA' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/admin/company-land/run', payload: { country: 'CA' } })).statusCode).toBe(401);
  });

  it('claim by DNS TXT record, then the Brand checkout (paid Landmark; the free claim is in golive-regressions)', async () => {
    const { config } = await import('../src/config.js');
    const price = config.COMPANY_CLAIM_PRICE_CENTS;
    config.COMPANY_CLAIM_PRICE_CENTS = 99000;
    onTestFinished(() => {
      config.COMPANY_CLAIM_PRICE_CENTS = price;
    });
    const [plot] = await db.select().from(schema.plots).where(and(eq(schema.plots.kind, 'showcase'), eq(schema.plots.status, 'showcase'))).limit(1);
    await db.update(schema.plots).set({ showcase: { ...plot!.showcase!, approved: true } }).where(eq(schema.plots.id, plot!.id));
    const u = await login();
    expect((await app.inject({ method: 'POST', url: `/v1/showcase/${plot!.slug}/claim/dns`, payload: { orgName: 'Xy' } })).statusCode).toBe(401);
    const start = json(await app.inject({ method: 'POST', url: `/v1/showcase/${plot!.slug}/claim/dns`, headers: u.headers, payload: { orgName: plot!.title } }));
    expect(start.record).toMatchObject({ type: 'TXT', host: expect.stringMatching(/^_flatmeta\./), value: expect.stringMatching(/^flatmeta-verify=[A-Za-z0-9]{24}$/) });
    let records: string[][] = [];
    setTxtResolver(async (host) => (host === start.record.host ? records : []));
    expect((await app.inject({ method: 'POST', url: `/v1/showcase/claim/${start.requestId}/verify-dns`, headers: u.headers })).statusCode).toBe(400);
    const stranger = await login();
    expect((await app.inject({ method: 'POST', url: `/v1/showcase/claim/${start.requestId}/verify-dns`, headers: stranger.headers })).statusCode).toBe(404);
    records = [['flatmeta-verify=wrong']];
    expect((await app.inject({ method: 'POST', url: `/v1/showcase/claim/${start.requestId}/verify-dns`, headers: u.headers })).statusCode).toBe(400);
    records = [[start.record.value.slice(0, 20), start.record.value.slice(20)]]; // long TXT values come in chunks
    const ok = json(await app.inject({ method: 'POST', url: `/v1/showcase/claim/${start.requestId}/verify-dns`, headers: u.headers }));
    expect(ok.status).toBe('verified');
    expect(ok.checkoutUrl ?? ok.comingSoon).toBeTruthy();
  });

  it('a takedown not handled within 48 hours hides the plot automatically', async () => {
    const [plot] = await db.select().from(schema.plots).where(and(eq(schema.plots.kind, 'showcase'), eq(schema.plots.status, 'showcase'))).limit(1);
    const res = await app.inject({ method: 'POST', url: `/v1/showcase/${plot!.slug}/takedown`, payload: { name: 'Legal Team', email: 'legal@example.com', message: 'Please remove this plot.' } });
    expect(json(res).message).toMatch(/48 hours/);
    expect((await takedownSla()).hidden).toBe(0); // fresh
    await db.update(schema.takedownRequests).set({ createdAt: new Date(Date.now() - 49 * 3600_000) }).where(and(eq(schema.takedownRequests.plotId, plot!.id), eq(schema.takedownRequests.status, 'open')));
    expect((await takedownSla()).hidden).toBeGreaterThanOrEqual(1);
    expect((await db.select().from(schema.plots).where(eq(schema.plots.id, plot!.id)))[0]!.status).toBe('hidden');
  });
});
