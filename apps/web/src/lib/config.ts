// Public configuration. Values come from the repo-root .env (loaded and exposed to the browser by next.config.ts);
// nothing here is secret. Every absolute URL is built from APP_URL, never from window.location or a hard-coded host.
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? 'FlatMeta';
export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3200').replace(/\/$/, '');
export const APP_ENV = process.env.NEXT_PUBLIC_APP_ENV ?? 'development';
export const PRODUCTION_DOMAIN = process.env.NEXT_PUBLIC_PRODUCTION_DOMAIN ?? 'flatmeta.io';
export const STAGING_DOMAIN = process.env.NEXT_PUBLIC_STAGING_DOMAIN ?? 'staging.flatmeta.io';
/**
 * GL1: the domain as people see it in copy ("your link: flatmeta.io/@you"): the production domain on production, else
 * this site's own host, so staging and a renamed domain show their real address. Never hard-code it in components.
 */
export const SITE_HOST = APP_ENV === 'production' ? PRODUCTION_DOMAIN : SITE_URL.replace(/^https?:\/\//, '').replace(/^www\./, '');
/** The production domain or one of its subdomains (www, staging …): the rule that no code names the domain itself (GL1). */
export const isOwnHost = (host: string) => host === PRODUCTION_DOMAIN || host.endsWith(`.${PRODUCTION_DOMAIN}`);
export const API_DOCS_URL = process.env.NEXT_PUBLIC_API_DOCS_URL || `${SITE_URL}/api/docs`;
export const MCP_URL = process.env.NEXT_PUBLIC_MCP_URL || `${SITE_URL}/api/mcp`;
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? '';
export const MAP_TILES_URL = process.env.NEXT_PUBLIC_MAP_TILES_URL || 'https://tiles.openfreemap.org/planet';
export const MAP_GLYPHS_URL = process.env.NEXT_PUBLIC_MAP_GLYPHS_URL || 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const MAP_STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL || '';
export const MAP_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || '© OpenStreetMap contributors · OpenFreeMap';
export const PLAUSIBLE_DOMAIN = process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN ?? '';
// Google Analytics 4 (e.g. G-XXXXXXX). Optional. Loads only after the visitor allows analytics cookies (PECR/GDPR).
const GA_RAW = (process.env.NEXT_PUBLIC_GA_ID ?? '').trim();
export const GA_ID = /^G-[A-Z0-9]{4,20}$/.test(GA_RAW) ? GA_RAW : '';
export const GOOGLE_AUTH = process.env.NEXT_PUBLIC_GOOGLE_AUTH === 'true';

/** Paid purchases (land beyond the free allowance, plans, upgrades, marketplace, Landmarks). Off at launch in production. */
export const PAID_CHECKOUT = process.env.NEXT_PUBLIC_PAID_CHECKOUT !== 'false';
export const FREE_LAND_CELLS = Number(process.env.NEXT_PUBLIC_FREE_LAND_CELLS ?? 100) || 100;
export const COMING_SOON = 'Paid features are coming soon. Free land, editing, chat and clans are open now.';

// Legal pages
export const COMPANY_NAME = process.env.NEXT_PUBLIC_COMPANY_NAME || 'MeWeBe';
export const COMPANY_COUNTRY = process.env.NEXT_PUBLIC_COMPANY_COUNTRY || 'United Kingdom';
/** S4: FlatMeta's own profiles elsewhere (comma-separated URLs), listed as `sameAs` in the site-wide Organization JSON-LD. */
export const SAME_AS = (process.env.NEXT_PUBLIC_SAME_AS ?? '').split(',').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s));
/** 15 Dec report fix 1: FlatMeta's own social accounts, linked from the footer and merged into Organization sameAs. */
export const FLATMETA_SOCIAL: readonly { label: string; url: string }[] = [
  { label: 'Facebook', url: 'https://www.facebook.com/flatmeta/' },
  { label: 'Instagram', url: 'https://www.instagram.com/flatmeta.io/' },
];
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || `hello@${PRODUCTION_DOMAIN}`;

/** The MeWeBe network hub, tagged for the link on the / map page (the site footer uses utm_medium=footer). */
export const MEWEBE_NETWORK_BADGE_URL = 'https://mewebe.com/network?utm_source=flatmeta&utm_medium=badge';
