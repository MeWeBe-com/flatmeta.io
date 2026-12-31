import type { Metadata } from 'next';
import { COMPANY_NAME, CONTACT_EMAIL, FLATMETA_SOCIAL, SAME_AS, SITE_URL } from './config';
import type { Plot } from './types';
import { t as tr } from './i18n';

const DAY_MAP: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

export const plotUrl = (slug: string) => `${SITE_URL}/p/${slug}`;
export const plotCoverJpg = (slug: string, w = 1200) => `${SITE_URL}/api/v1/plots/${slug}/cover.jpg?w=${w}`;

const KIND_LABEL: Record<string, string> = { showcase: 'Company', landmark: 'Landmark', homestead: 'Homestead', standard: 'Plot' };
const SHORT_COUNTRY: Record<string, string> = { US: 'USA', GB: 'UK', AE: 'UAE' };

/** Cuts text at a word boundary so it fits `max` characters (no half words, no dangling punctuation). */
export function trimWords(text: string, max: number) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  return (at > max * 0.4 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:·–-]+$/, '');
}

/** The first sentence of a Markdown description, as plain text. */
function firstSentence(md: string | null | undefined) {
  if (!md) return '';
  const plain = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^(.{20,200}?[.!?])(\s|$)/.exec(plain);
  return (m ? m[1] : plain.slice(0, 160)).trim();
}

/** Where a plot is, for titles and descriptions: "San Jose, USA", "Fremont, United States of America" or the country. */
function placeOf(p: Plot, short = false) {
  const city = p.showcase?.city ?? (p.regionSlug ? p.regionSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : null);
  const country = p.countryCode ? (short ? SHORT_COUNTRY[p.countryCode] ?? p.countryName : p.countryName) : null;
  return [city, country].filter(Boolean).join(', ');
}

/**
 * S3: a unique 140–160 character description for every plot page:
 * "{Title} on FlatMeta: {tagline or first sentence}. {Kind} land in {City}, {Country} · {cells} cells{ · owned by @handle}."
 * Trimmed at a word boundary; padded with what you can do there when it would be too short.
 */
export function plotMetaDescription(p: Plot) {
  const name = p.showcase?.brand ?? p.title;
  const lead = (p.tagline ?? firstSentence(p.descriptionMd)).replace(/[.!?\s]+$/, '');
  const where = placeOf(p);
  const kind = KIND_LABEL[p.kind] ?? 'Plot';
  const facts = [`${kind} land${where ? ` in ${where}` : ''}`, `${p.cellCount} ${p.cellCount === 1 ? 'cell' : 'cells'}`, p.owner?.handle ? `owned by @${p.owner.handle}` : ''].filter(Boolean).join(' · ');
  let text = `${name} on FlatMeta${lead ? `: ${lead}` : ''}. ${facts}.`;
  if (text.length < 140) text += ' Visit it on the shared world map, explore the area and say hello.';
  if (text.length < 140) text += ' Claim land next to it.';
  return trimWords(text, 160);
}

/** S3: the page title (≤ 60 characters). "Tesla on FlatMeta · San Jose, USA"; people's plots: "Harbour Bakery · London, UK". */
export function plotTitle(p: Plot) {
  const where = placeOf(p, true);
  const head = p.showcase ? `${p.showcase.brand} on FlatMeta` : p.title;
  const full = where ? `${head} · ${where}` : head;
  if (full.length <= 60) return full;
  const country = p.countryCode ? SHORT_COUNTRY[p.countryCode] ?? p.countryName : null;
  const shorter = country ? `${head} · ${country}` : head;
  return shorter.length <= 60 ? shorter : trimWords(head, 60);
}

/** The home page's title (the layout's default title). */
export const HOME_TITLE = `${tr('app.name')} · ${tr('app.tagline')}`;

/**
 * 9 Dec 2026 (site fixes, carried over from 7 Dec): share tags that match the page. og:url is the canonical URL,
 * og:title and twitter:title are the page's own <title>, og:description and twitter:description its meta description.
 * Without this every page inherited the layout's home-page share title and no og:url. Wrap a page's metadata:
 * `export const metadata = withSocial({ title, description, alternates: { canonical } })`. Fields a page sets in
 * openGraph or twitter itself (images, type, locale) are kept.
 */
export function withSocial(m: Metadata): Metadata {
  const raw = m.alternates?.canonical;
  const canonical = typeof raw === 'string' ? raw : raw instanceof URL ? raw.toString() : (raw?.url?.toString() ?? undefined);
  const url = canonical; // a relative canonical resolves against metadataBase, exactly like <link rel="canonical">
  const t = m.title;
  const title =
    typeof t === 'string' ? `${t} · FlatMeta` : t && typeof t === 'object' && 'absolute' in t && t.absolute ? t.absolute : t && typeof t === 'object' && 'default' in t ? t.default : HOME_TITLE;
  const description = m.description ?? tr('app.description'); // the layout's description when the page has none
  return {
    ...m,
    // The site share image unless the page sets its own (a page's openGraph replaces the layout's, image included).
    openGraph: { type: 'website', siteName: 'FlatMeta', images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: title }], ...(m.openGraph ?? {}), title, description, ...(url ? { url } : {}) },
    twitter: { card: 'summary_large_image', ...(m.twitter ?? {}), title, description },
  };
}

/**
 * S4: titles get "· FlatMeta" from the layout template only when they don't already say FlatMeta
 * ("About FlatMeta · FlatMeta" before). Use as `title: siteTitle('…')`.
 */
export function siteTitle(title: string): string | { absolute: string } {
  // S4: a title that already names FlatMeta is used as is (no "· FlatMeta" twice), cut to 60 characters.
  return /flatmeta/i.test(title) ? { absolute: title.length > 60 ? trimWords(title, 60) : title } : title;
}

/**
 * S3: JSON-LD for a plot page.
 * - company and showcase plots: Place + Organization (name, official url, sameAs Wikidata, logo, address, geo);
 * - business plots: LocalBusiness; landmarks owned by an organisation: Organization;
 * - people's plots: Place + CreativeWork (the mini-page: author, dateModified);
 * - every plot: BreadcrumbList.
 */
export function plotJsonLd(p: Plot) {
  const geo = { '@type': 'GeoCoordinates', latitude: Number(p.center.lat.toFixed(6)), longitude: Number(p.center.lng.toFixed(6)) };
  const address = p.countryCode ? { '@type': 'PostalAddress', ...(p.showcase?.city ? { addressLocality: p.showcase.city } : {}), addressCountry: p.countryCode } : undefined;
  const base = {
    '@context': 'https://schema.org',
    name: p.title,
    description: plotMetaDescription(p),
    url: plotUrl(p.slug),
    image: p.coverImageUrl ? plotCoverJpg(p.slug) : undefined,
    geo,
    sameAs: p.links.map((l) => l.url).slice(0, 5),
  };
  const out: Record<string, unknown>[] = [];
  if (p.showcase) {
    const org: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': `${plotUrl(p.slug)}#organization`,
      name: p.showcase.brand,
      ...(p.showcase.website ? { url: p.showcase.website } : {}),
      ...(p.showcase.sourceUrl && /wikidata\.org/.test(p.showcase.sourceUrl) ? { sameAs: [p.showcase.sourceUrl] } : {}),
      ...(p.showcase.logo ? { logo: p.showcase.logo.url.startsWith('http') ? p.showcase.logo.url : `${SITE_URL}${p.showcase.logo.url}` } : {}),
      ...(address ? { address } : {}),
    };
    out.push(
      {
        ...base,
        '@type': 'Place',
        name: `${p.showcase.brand} on FlatMeta`,
        ...(address ? { address } : {}),
        // A place on FlatMeta reserved for this organisation (not affiliated, unclaimed): it is *about* the organisation.
        about: { '@id': org['@id'] },
        additionalProperty: { '@type': 'PropertyValue', name: 'status', value: 'Reserved for this organisation, not affiliated with FlatMeta' },
      },
      org,
    );
  } else if (p.business) {
    out.push({
      ...base,
      '@type': 'LocalBusiness',
      telephone: p.business.phone,
      email: p.business.email,
      address: p.business.address ? { '@type': 'PostalAddress', streetAddress: p.business.address, addressCountry: p.countryCode ?? undefined } : address,
      openingHoursSpecification: Object.entries(p.business.hours ?? {}).flatMap(([d, ranges]) =>
        (ranges ?? []).map(([opens, closes]) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_MAP[d], opens, closes })),
      ),
    });
  } else if (p.kind === 'landmark' && p.owner?.type === 'org') {
    out.push({ ...base, '@type': 'Organization', logo: p.owner.avatarUrl ?? undefined, address });
  } else {
    const place = { ...base, '@type': 'Place', '@id': `${plotUrl(p.slug)}#place`, ...(address ? { address } : {}) };
    out.push(place, {
      '@context': 'https://schema.org',
      '@type': 'CreativeWork',
      name: p.title,
      url: plotUrl(p.slug),
      about: { '@id': place['@id'] },
      ...(p.owner ? { author: { '@type': p.owner.type === 'org' ? 'Organization' : 'Person', name: p.owner.displayName, url: `${SITE_URL}/${p.owner.type === 'org' ? 'o' : 'u'}/${p.owner.handle}` } } : {}),
      ...(p.contentModifiedAt ? { dateModified: p.contentModifiedAt } : {}),
      inLanguage: 'en',
    });
  }
  out.push({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'FlatMeta', item: SITE_URL },
      ...(p.countryCode ? [{ '@type': 'ListItem', position: 2, name: p.countryName ?? p.countryCode, item: `${SITE_URL}/c/${p.countryCode.toLowerCase()}` }] : []),
      { '@type': 'ListItem', position: p.countryCode ? 3 : 2, name: p.showcase?.brand ?? p.title, item: plotUrl(p.slug) },
    ],
  });
  return out;
}

/** S4: the one FlatMeta Organization node, on every page (layout); other nodes point at it by `@id`. */
export const ORG_ID = `${SITE_URL}/#organization`;
/** The registered company that runs FlatMeta (footer: Company No. 13864849, England & Wales). */
export const COMPANY_LEGAL_NAME = 'MeWeBe Limited';
export function organizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'FlatMeta',
    url: SITE_URL,
    logo: { '@type': 'ImageObject', url: `${SITE_URL}/icons/icon-512.png`, width: 512, height: 512 },
    description: 'A shared world map where people, businesses and brands own land.',
    // 15 Dec report fix 1: our own social accounts, merged with any configured profiles (no duplicates).
    sameAs: [...new Set([...SAME_AS, ...FLATMETA_SOCIAL.map((s) => s.url)])],
    email: CONTACT_EMAIL,
    // 13 Dec report fix 4: the operator's legal name and contact, as in the footer and on /about/facts.
    parentOrganization: { '@type': 'Organization', name: COMPANY_NAME, legalName: COMPANY_LEGAL_NAME, email: CONTACT_EMAIL },
  };
}

/**
 * GL7: FlatMeta as a SoftwareApplication (pricing page), with one Offer per plan from the live price list. Prices are
 * never invented: no plans from the API, no offers.
 */
export function softwareAppJsonLd(plans: { key: string; name: string; month: number }[] = []) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'FlatMeta',
    url: SITE_URL,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web browser',
    description: 'A shared world map where people, businesses and brands claim land and publish a page on it. Your first square is free; after that, land is $1 a square.',
    publisher: { '@id': ORG_ID },
    ...(plans.length
      ? { offers: plans.map((p) => ({ '@type': 'Offer', name: p.name, price: (p.month / 100).toFixed(2), priceCurrency: 'USD', url: `${SITE_URL}/pricing#${p.key}`, ...(p.month > 0 ? { priceSpecification: { '@type': 'UnitPriceSpecification', price: (p.month / 100).toFixed(2), priceCurrency: 'USD', unitCode: 'MON' } } : {}) })) }
      : {}),
  };
}

/**
 * S4: a BreadcrumbList for a hub page: FlatMeta (home) first, the page itself last. `path`s are site paths; the last
 * one must be the page's canonical path (with ?page= on later pages).
 */
export function breadcrumbJsonLd(trail: { name: string; path: string }[]) {
  const items = [{ name: 'FlatMeta', path: '' }, ...trail];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x.name, item: `${SITE_URL}${x.path}` })),
  };
}

/** S4: a hub page's breadcrumbs as a script tag. */
export function Breadcrumbs({ trail }: { trail: { name: string; path: string }[] }) {
  return <JsonLd data={breadcrumbJsonLd(trail)} />;
}

export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
