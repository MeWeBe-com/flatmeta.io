import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { config } from '../config.js';
import { db, schema } from '../db/client.js';
import type { Plot } from '../db/schema.js';
import { queueExternal, SAFE_SUFFIX } from '../ai/image/index.js';
import { logger } from '../lib/logger.js';
import { storeImage } from '../lib/storage.js';
import { entityClaims, firstString, json, resolveQid, stripHtml, wikimedia } from './logos.js';

/**
 * Y3.0 (23 Dec 2026, owner): company land gets a real, relevant picture instead of the same sector pattern for every
 * company. In order:
 *   1. The company's own image on Wikidata (P18), through the Commons API: most are photos of the company's
 *      headquarters. Only free licences (CC0, public domain, CC BY, CC BY-SA), never a logo or an SVG; the author,
 *      licence and file page are stored and shown on the plot page (CC BY needs that).
 *   2. Otherwise the procedural art stays, and, with COMPANY_LAND_EXTERNAL_ART on, a company-specific prompt is
 *      queued for the Google Flow pipeline (EXTERNAL_IMAGE_DIR/outbox → inbox, imported hourly). No paid API is called
 *      here: a paid image engine needs a budget the owner approves (the cost rule in ai/image).
 */

export interface FoundPhoto {
  jpg: Buffer;
  file: string;
  sourceUrl: string;
  license: string;
  author: string | null;
}

const PHOTO_MAX_BYTES = 8_000_000;
/** Free licences whose terms we meet by naming the author and licence and linking the file page. */
export function freeLicence(short: string | null | undefined): boolean {
  const s = (short ?? '').trim().toLowerCase();
  if (!s) return false;
  if (/non-?commercial|\bnc\b|no derivatives|\bnd\b|fair use|non-free|copyrighted/.test(s)) return false;
  return /^(cc0|cc-0|public domain|pd\b|pd-|cc by(-sa)?(\s|-|$)|cc-by(-sa)?(\s|-|$)|attribution)/.test(s);
}
/** A logo or icon is not a picture of the place: those stay badge-sized (H1), never a cover. */
export const looksLikeLogo = (file: string) => /\.svg$/i.test(file) || /\b(logo|logotype|wordmark|icon|emblem|symbol)\b/i.test(file.replace(/[_-]/g, ' '));

export async function wikidataPhoto(qid: string): Promise<FoundPhoto | null> {
  if (!/^Q\d+$/.test(qid)) return null;
  const file = firstString((await entityClaims([qid]))[qid] ?? {}, 'P18');
  if (!file || looksLikeLogo(file)) return null;
  const d = await json(`https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1600&titles=${encodeURIComponent(`File:${file}`)}`);
  const page = Object.values(((d.query as { pages?: Record<string, unknown> })?.pages ?? {}) as Record<string, { imageinfo?: Record<string, unknown>[] }>)[0];
  const info = page?.imageinfo?.[0] as { thumburl?: string; url?: string; mime?: string; width?: number; descriptionurl?: string; extmetadata?: Record<string, { value?: string }> } | undefined;
  if (!info || !/^image\/(jpeg|png|webp)$/.test(info.mime ?? '')) return null;
  if ((info.width ?? 0) < 640) return null; // too small for a cover
  const meta = info.extmetadata ?? {};
  const license = stripHtml(meta.LicenseShortName?.value ?? meta.License?.value ?? '');
  if (!freeLicence(license)) return null;
  const img = await wikimedia(info.thumburl ?? info.url!, PHOTO_MAX_BYTES, 'image/*');
  if (img.status !== 200) return null;
  // A wide cover, cropped to what matters in the picture (sharp's attention crop), as JPEG for storeImage.
  const jpg = await sharp(img.body).rotate().resize({ width: 1536, height: 1024, fit: 'cover', position: sharp.strategy.attention }).jpeg({ quality: 86 }).toBuffer();
  return {
    jpg,
    file,
    sourceUrl: info.descriptionurl ?? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`,
    license,
    author: stripHtml(meta.Artist?.value ?? '').slice(0, 300) || null,
  };
}

/** The Google Flow prompt for one company: its own sector, city and name, never a logo or text. */
export function companyArtPrompt(p: Pick<Plot, 'title'> & { showcase: Pick<NonNullable<Plot['showcase']>, 'brand' | 'sector' | 'city' | 'imagePrompt'> | null }): string {
  const sc = p.showcase;
  const brand = sc?.brand ?? p.title;
  const where = sc?.city ? ` in ${sc.city}` : '';
  const scene = (sc?.imagePrompt ?? '').replace(/^Generic [^:]*: /, '').replace(/\s*No text, no logos, no brand marks\.?$/, '').trim();
  return `A wide, warm, inviting illustration of the welcome plaza outside ${brand}'s headquarters${where}, a ${(sc?.sector ?? 'business').toLowerCase()} company: ${scene || 'a modern plaza with a welcome desk'}. Local architecture and light of the city, people walking by. ${SAFE_SUFFIX}`;
}

/** Puts a found photo on a company plot as its cover, with its credit. */
export async function applyPhoto(plot: Plot, photo: FoundPhoto): Promise<string> {
  const img = await storeImage(photo.jpg, { source: 'commons', folder: 'showcase' });
  const credit = { url: img.url, source: 'commons' as const, sourceUrl: photo.sourceUrl, license: photo.license, author: photo.author, file: photo.file };
  await db
    .update(schema.plots)
    .set({ coverImageUrl: img.url, thumbUrl: img.thumbUrl, showcase: sql`coalesce(${schema.plots.showcase}, '{}'::jsonb) || ${JSON.stringify({ photo: credit })}::jsonb`, updatedAt: new Date() })
    .where(eq(schema.plots.id, plot.id));
  return img.url;
}

export type PhotoOutcome = 'photo' | 'queued' | 'none';

/** One company plot: its Commons photo if there is a free one, else (optionally) a Google Flow prompt. Never throws. */
export async function upgradeCompanyArt(plot: Plot, qid: string | null): Promise<PhotoOutcome> {
  try {
    if (config.COMPANY_LAND_PHOTOS && qid) {
      const photo = await wikidataPhoto(qid);
      if (photo) {
        await applyPhoto(plot, photo);
        return 'photo';
      }
    }
    if (config.COMPANY_LAND_EXTERNAL_ART) {
      await queueExternal(`showcase-${plot.slug}`, companyArtPrompt(plot));
      return 'queued';
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message, plot: plot.slug }, 'company art upgrade failed; the procedural cover stays');
  }
  return 'none';
}

/** Is this cover still the generated pattern (so a photo may replace it)? Covers people chose are never replaced. */
async function coverIsProcedural(plot: Plot): Promise<boolean> {
  if (!plot.coverImageUrl) return true;
  const [m] = await db.select({ source: schema.media.source }).from(schema.media).where(eq(schema.media.url, plot.coverImageUrl));
  return !m || m.source === 'procedural';
}

/**
 * Backfill for the company plots already on the map (`npm run company-land:photos`). Reserved, unclaimed company plots
 * only, and only where the cover is still the procedural pattern. Dry run unless apply.
 */
export async function backfillCompanyPhotos(opts: { apply: boolean; country?: string; limit?: number; onProgress?: (m: string) => void }) {
  const P = schema.plots;
  const rows = await db
    .select()
    .from(P)
    // Company plots are stored with status 'showcase' (showcase/generator.ts); 'hidden' ones were taken down, so they
    // are left alone. (30 Dec 2026: this matched 'active'/'hidden' only, so it found 0 of the ~397 plots on live.)
    .where(and(eq(P.kind, 'showcase'), inArray(P.status, ['showcase', 'active']), isNotNull(P.showcase), sql`${P.ownerUserId} is null and ${P.ownerOrgId} is null`, opts.country ? eq(P.countryCode, opts.country.toUpperCase()) : sql`true`))
    .orderBy(P.createdAt)
    .limit(opts.limit ?? 5000);
  const out = { checked: 0, photo: 0, queued: 0, none: 0, keptChosenCover: 0, examples: [] as string[] };
  for (const plot of rows) {
    out.checked++;
    if (plot.showcase?.photo) continue; // already has one
    if (!(await coverIsProcedural(plot))) {
      out.keptChosenCover++;
      continue;
    }
    let qid = plot.showcase?.source === 'wikidata' ? (plot.showcase.sourceId ?? null) : (plot.showcase?.wikidataId ?? null);
    if (!qid && plot.showcase?.brand && plot.showcase.website) qid = await resolveQid(plot.showcase.brand, plot.showcase.website).catch(() => null);
    if (!opts.apply) {
      const photo = qid && config.COMPANY_LAND_PHOTOS ? await wikidataPhoto(qid).catch(() => null) : null;
      const r: PhotoOutcome = photo ? 'photo' : config.COMPANY_LAND_EXTERNAL_ART ? 'queued' : 'none';
      out[r]++;
      if (photo && out.examples.length < 12) out.examples.push(`${plot.slug}: ${photo.file} (${photo.license})`);
      opts.onProgress?.(`${(photo ? 'photo' : r).padEnd(6)} ${plot.slug}${photo ? ` (${photo.license})` : ''}`); // the dry run takes minutes: show it moving
      continue;
    }
    const r = await upgradeCompanyArt(plot, qid);
    out[r]++;
    opts.onProgress?.(`${r.padEnd(6)} ${plot.slug}`);
  }
  return out;
}
