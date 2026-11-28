import { and, eq, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/client.js';
import { CITIES } from '../data/cities.js';
import { publicShowcase } from '../lib/visibility.js';

/** A city needs at least this many public company plots for its own /brands/city/<slug> page (thin pages otherwise). */
export const MIN_CITY_BRANDS = 3;

/** /brands/city/<slug>: lowercase, accents stripped (NFD), anything else that is not a letter or digit becomes '-'. */
export function citySlug(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The match /v1/brands?city= uses: the showcase's city, trimmed and case-insensitive. */
export const cityKey = () => sql`lower(btrim(${schema.plots.showcase}->>'city'))`;

/**
 * A featured city's own country. A company plot's `city` is the nearest featured city within 40 km, whatever the
 * country (land.ts before 28 Nov 2026), so Malmö and Lund firms read "Copenhagen" (DK) while their land is in SE.
 * A city page lists only plots in that city's own country, so "based in <City>" stays true.
 */
const CITY_COUNTRY = new Map(CITIES.map((c) => [c.name.toLowerCase(), c.country]));
export const cityCountry = (name: string): string | null => CITY_COUNTRY.get(name.trim().toLowerCase()) ?? null;

/** The filter /v1/brands?city= uses: the showcase city (trimmed, any case) and, for a featured city, its country. */
export function cityWhere(name: string): SQL {
  const cc = cityCountry(name);
  const byName = sql`${cityKey()} = lower(${name.trim()})`;
  return cc ? and(byName, eq(schema.plots.countryCode, cc))! : byName;
}

export interface BrandCity { slug: string; name: string; count: number; countries: string[]; lastmod: string | null }

/**
 * Cities with at least MIN_CITY_BRANDS public company plots, grouped by the city name alone (not by country: a plot's
 * country is where its land is, and one city can show up under more than one country code). The display name is the
 * most common spelling. Two names that only differ by accents or punctuation share a slug: the bigger one keeps it,
 * so the page's count always equals what /v1/brands?city=<name> lists.
 */
export async function brandCities(): Promise<BrandCity[]> {
  const P = schema.plots;
  const key = cityKey();
  const rows = await db
    .select({
      key: sql<string>`${key}`,
      cc: P.countryCode,
      name: sql<string>`mode() within group (order by btrim(${P.showcase}->>'city'))`,
      count: sql<number>`count(*)::int`,
      lastmod: sql<string | null>`max(coalesce(${P.lastEditedAt}, ${P.publishedAt}, ${P.createdAt}))`,
    })
    .from(P)
    .where(sql`${publicShowcase()} and ${key} <> ''`)
    .groupBy(key, P.countryCode);
  // Sum per city name, leaving out plots outside a featured city's own country (see cityCountry).
  const byKey = new Map<string, { name: string; nameCount: number; count: number; countries: Set<string>; lastmod: string | null }>();
  for (const r of rows) {
    const cc = r.cc?.trim() ?? null;
    const own = cityCountry(r.key);
    if (own && cc !== own) continue;
    const g = byKey.get(r.key) ?? { name: r.name, nameCount: 0, count: 0, countries: new Set<string>(), lastmod: null };
    if (r.count > g.nameCount) {
      g.name = r.name;
      g.nameCount = r.count;
    }
    g.count += r.count;
    if (cc) g.countries.add(cc);
    if (r.lastmod && (!g.lastmod || new Date(r.lastmod) > new Date(g.lastmod))) g.lastmod = r.lastmod;
    byKey.set(r.key, g);
  }
  const sorted = [...byKey.values()].filter((g) => g.count >= MIN_CITY_BRANDS).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const bySlug = new Map<string, BrandCity>();
  for (const g of sorted) {
    const slug = citySlug(g.name);
    if (!slug || bySlug.has(slug)) continue; // sorted by count: the first spelling is the bigger one
    bySlug.set(slug, { slug, name: g.name, count: g.count, countries: [...g.countries].sort(), lastmod: g.lastmod ? new Date(g.lastmod).toISOString() : null });
  }
  return [...bySlug.values()];
}
