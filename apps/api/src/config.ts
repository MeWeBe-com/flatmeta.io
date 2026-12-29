import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  APP_NAME: z.string().default('FlatMeta'),
  HOST: z.string().default('127.0.0.1'),
  // 3000, 3010 and 3100 are taken on the shared server, so every default stays clear of them.
  PORT: z.coerce.number().default(3201),
  MCP_PORT: z.coerce.number().optional(),
  WORKER_HEALTH_PORT: z.coerce.number().default(3203),
  LOG_LEVEL: z.string().default('info'),
  TRUST_PROXY: bool,

  // Public origin of the site. Every absolute URL, redirect, email link and share card is built from it.
  APP_URL: z.string().default('http://localhost:3200'),
  // Public base of the API (docs, MCP, webhooks). Defaults to APP_URL + /api (the proxy strips the prefix).
  API_URL: z.string().default(''),
  // Separate origin that serves owner custom HTML (G8), e.g. https://usercontent.flatmeta.io. Empty: served from /api
  // on the site's own origin (dev and tests only; production should always set it).
  USERCONTENT_URL: z.string().default(''),
  PRODUCTION_DOMAIN: z.string().default('flatmeta.io'),
  STAGING_DOMAIN: z.string().default('staging.flatmeta.io'),

  DATABASE_URL: z.string().default('postgres://flatmeta:flatmeta@localhost:5432/flatmeta'),
  DATABASE_URL_TEST: z.string().default('postgres://flatmeta:flatmeta@localhost:5432/flatmeta_test'),
  REDIS_URL: z.string().default('redis://localhost:6379/0'),
  REDIS_PREFIX: z.string().default('fm'),

  SESSION_SECRET: z.string().default('dev-only-insecure-secret'),
  COOKIE_DOMAIN: optional,
  // GL6: where server and browser errors are reported (a Slack/Discord/Google Chat or incident webhook URL; JSON
  // { text }). Empty = logs only. Never commit a webhook URL that carries a token.
  ERROR_WEBHOOK_URL: optional,
  COOKIE_SECURE: bool,
  // GL1: the brand, domain and every address come from here (APP_NAME, APP_URL, PRODUCTION_DOMAIN, MAIL_FROM,
  // CONTACT_EMAIL): switching domain is a .env change. Empty = derived from PRODUCTION_DOMAIN in load().
  SEED_ADMIN_EMAIL: z.string().default(''),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,

  SMTP_HOST: optional,
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: optional,
  SMTP_PASS: optional,
  SMTP_SECURE: bool,
  MAIL_FROM: z.string().default(''),
  MAIL_REPLY_TO: optional,
  // Resend (https://resend.com) is the primary email provider; SMTP is the fallback; neither = log only.
  RESEND_API_KEY: optional,
  RESEND_WEBHOOK_SECRET: optional, // whsec_… from the Resend webhook; enables /v1/email/webhooks/resend
  EMAIL_QUEUE: z.enum(['auto', 'true', 'false']).default('auto'), // auto = queue through the worker whenever a real provider is set
  EMAIL_RATE_PER_SECOND: z.coerce.number().int().min(1).max(100).default(2), // Resend's default API limit is 2 requests/s
  ADMIN_EMAILS: z.string().default(''), // extra comma-separated addresses for admin notifications (admins in the DB are always included)

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  MEDIA_DIR: z.string().default('./storage/media'),
  MEDIA_PUBLIC_URL: z.string().default('/media'),
  S3_ENDPOINT: optional,
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_PUBLIC_URL: optional,

  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  // GL4: the publishable key (pk_live_/pk_test_), kept beside the secret so the pair can be checked (same mode).
  STRIPE_PUBLISHABLE_KEY: optional,
  // GL4: PayPal Checkout as a second way to pay one-time orders. Sandbox until PAYPAL_ENV=live. Never commit these.
  PAYPAL_CLIENT_ID: optional,
  PAYPAL_CLIENT_SECRET: optional,
  PAYPAL_ENV: z.enum(['sandbox', 'live']).default('sandbox'),
  STRIPE_PRICE_PLUS_MONTH: optional,
  STRIPE_PRICE_PLUS_YEAR: optional,
  STRIPE_PRICE_BUSINESS_MONTH: optional,
  STRIPE_PRICE_BUSINESS_YEAR: optional,
  STRIPE_PRICE_BRAND_MONTH: optional,
  STRIPE_PRICE_BRAND_YEAR: optional,
  STRIPE_AUTOMATIC_TAX: bool,
  // Price IDs above win. Without them, prices are found by lookup key (created by scripts/stripe-sync.ts):
  // <prefix>_<plan>_<interval>, e.g. flatmeta_plus_month.
  STRIPE_LOOKUP_PREFIX: z.string().regex(/^[a-z0-9_]+$/).default('flatmeta'),
  CURRENCY: z.string().default('usd'),
  // The exact name of the Stripe account the keys must belong to (payments:check and Admin → Overview check it).
  // Empty = APP_NAME. Set it when several sites share one account, e.g. STRIPE_ACCOUNT_NAME=Mewebe.com Sites.
  STRIPE_ACCOUNT_NAME: z.string().trim().default(''),
  // FlatMeta's own Stripe customer-portal configuration (headline, flatmeta.io terms, the six FlatMeta prices).
  // Empty = bpc_1Ui75yAbhdFhpdcbgp4I6R8h with a live key (it exists only in the live account), none with a test key.
  STRIPE_PORTAL_CONFIGURATION: z.string().trim().regex(/^(bpc_[A-Za-z0-9]+)?$/).default(''),
  // Show sign-in codes on screen (and in the log) instead of emailing them. auto = only when no SMTP is set
  // and APP_ENV is not production. Never allowed in production.
  DEV_CODE_ECHO: z.enum(['auto', 'true', 'false']).default('auto'),
  PAYMENTS_MOCK: z
    .string()
    .optional()
    .transform((v) => v !== 'false' && v !== '0'),
  // Paid purchases (land beyond the free allowance, plans, upgrades, AI packs, marketplace, Landmark claims).
  // auto = off in production (launch without payments), on elsewhere. Off: every checkout answers "coming soon".
  PAID_CHECKOUT_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
  // While paid checkout is off, each person (or organisation) can claim this many squares free in total.
  FREE_LAND_CELLS: z.coerce.number().int().min(1).max(10_000).default(100),
  // G11: extra free squares for both people when an invited friend claims their first land.
  REFERRAL_BONUS_CELLS: z.coerce.number().int().min(0).max(1000).default(10),
  REFERRAL_MAX_PER_DAY: z.coerce.number().int().min(0).max(1000).default(20),
  // G12: reserved land for companies near their public HQ, sourced from Wikidata (CC0) by a daily worker job.
  // auto = on for staging and production, off in development and tests.
  COMPANY_LAND_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
  // First: the top N companies in each of these countries (ones the curated showcase doesn't cover yet).
  COMPANY_LAND_FIRST_COUNTRIES: z.string().default('CA,MX,IT,NL,SE,CH,KR,SG,ZA,NG'),
  COMPANY_LAND_FIRST_PER_COUNTRY: z.coerce.number().int().min(1).max(500).default(50),
  // Then: this many new companies a day, rotating through these countries. Y3.0: "all" (the default) is every
  // country on the map, so company land keeps growing worldwide; a comma list limits it.
  COMPANY_LAND_PER_DAY: z.coerce.number().int().min(0).max(1000).default(40),
  COMPANY_LAND_COUNTRIES: z.string().default('all'),
  // Y3.0: covers from the company's own free-licence Wikidata/Commons image (mostly its headquarters), with credit.
  COMPANY_LAND_PHOTOS: bool.default(true),
  // Y3.0: without a free photo, queue a company-specific prompt for the Google Flow pipeline (EXTERNAL_IMAGE_DIR).
  COMPANY_LAND_EXTERNAL_ART: bool.default(false),
  // Passing the automatic location check makes a plot visible; failing ones wait for an admin.
  COMPANY_LAND_AUTO_VERIFY: bool.default(true),
  // H1: small official logos on company plots (badge only). false hides every logo at once.
  COMPANY_LAND_LOGOS: bool.default(true),
  WIKIDATA_SPARQL_URL: z.string().default('https://query.wikidata.org/sparql'),
  // Showcase plots need an admin-checked location before they appear publicly. auto = only in production.
  SHOWCASE_REQUIRE_LOCATION_CHECK: z.enum(['auto', 'true', 'false']).default('auto'),
  // Legal pages and emails.
  COMPANY_NAME: z.string().default('MeWeBe'),
  COMPANY_COUNTRY: z.string().default('United Kingdom'),
  // 0021: the Stripe account is shared by MeWeBe's sites; every Checkout we create carries metadata.venture=<this>, and
  // the webhook ignores objects tagged for another venture. Empty = APP_NAME in lower case (flatmeta).
  STRIPE_VENTURE: z.string().default(''),
  // 9 Dec 2026: staff and QA accounts never show in the public Live feed (lib/internal-accounts.ts). Comma lists.
  INTERNAL_EMAIL_DOMAINS: z.string().default('mewebe.com'),
  INTERNAL_EMAIL_PREFIXES: z.string().default('flatmeta-qa-'),
  CONTACT_EMAIL: z.string().default(''),
  // GL3b: what claiming a reserved company plot costs. 0 = free: verified staff get the page at once and are offered
  // Business. Set to 99000 for the one-time Landmark ($990, includes 3 months of Brand).
  COMPANY_CLAIM_PRICE_CENTS: z.coerce.number().int().min(0).default(0),
  // GL3b: a launch offer shown on /pricing and after a claim (plain text, e.g. "Founding companies: 50% off the first
  // year of Business with code FOUNDING50"). The code itself is a Stripe promotion code (Checkout accepts codes).
  LAUNCH_OFFER: z.string().default(''),
  // R3d: founding customers. FOUNDING_SEATS places (0 hides the block); a place is taken by each verified company claim
  // and each active Business or Brand subscription, counted from the database (never invented).
  FOUNDING_SEATS: z.coerce.number().int().min(0).default(50),

  AI_TEXT_PROVIDER: z.enum(['anthropic', 'openai', 'gemini', 'heuristic', '']).optional(),
  ANTHROPIC_API_KEY: optional,
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
  ANTHROPIC_MODEL_FAST: z.string().default('claude-opus-5-5'),
  OPENAI_API_KEY: optional,
  OPENAI_MODEL: z.string().default('gpt-5'),
  OPENAI_IMAGE_MODEL: z.string().default('gpt-image-1'),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_IMAGE_MODEL: z.string().default('imagen-4.0-generate-001'),
  AI_IMAGE_PROVIDER: z.enum(['procedural', 'openai', 'gemini', 'external']).default('procedural'),
  // 3 Dec 2026 owner cost-control rule (ai/spend.ts): paid AI runs only for an AI Design the customer paid for, when
  // that payment covers its estimated cost. Never for free, anonymous, background or admin work.
  // Kill switch: AI_PAID_ENABLED=false stops every paid AI call at once (templates and procedural art take over).
  AI_PAID_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Estimated cost of one design run, in US cents: the copy (one text call) and each paid cover image (3 per run).
  AI_DESIGN_TEXT_COST_CENTS: z.coerce.number().min(0).max(1000).default(10),
  AI_IMAGE_COST_CENTS: z.coerce.number().min(0).max(1000).default(8),
  // Daily spending caps (estimated cents): per account, and for the whole site. 0 = no paid AI.
  AI_DAILY_CAP_CENTS_PER_ACCOUNT: z.coerce.number().int().min(0).max(100000).default(100),
  AI_DAILY_CAP_CENTS_TOTAL: z.coerce.number().int().min(0).max(1000000).default(2000),
  EXTERNAL_IMAGE_DIR: z.string().default('./storage/external'),
  AI_MODERATION_PROVIDER: z.enum(['openai', 'anthropic', 'heuristic', '']).optional(),
  MODERATION_BLOCKLIST: z.string().default(''),

  GEOCODER_URL: z.string().default('https://photon.komoot.io/api'),
  GEOCODER_USER_AGENT: z.string().default(''),

  // Marketplace (Phase 1 §12.4)
  MARKETPLACE_FEE_BPS: z.coerce.number().int().min(0).max(5000).default(1000), // 10%
  MARKETPLACE_MIN_HOLD_DAYS: z.coerce.number().min(0).default(7), // a plot must be held this long before resale
  MARKETPLACE_PRICE_CAP_MULT: z.coerce.number().min(1).default(50), // x tier price, during the cap window
  MARKETPLACE_PRICE_CAP_DAYS: z.coerce.number().min(0).default(30),
  MARKETPLACE_MIN_PRICE_CENTS: z.coerce.number().int().min(50).default(200),
  PAYOUT_MIN_CENTS: z.coerce.number().int().min(0).default(500),

  RATE_LIMIT_PER_MINUTE: z.coerce.number().default(300),
  // Multiplies the per-route limits (e.g. /plots/nearest's 60 a minute). 1 in production; the CI test stack, where one IP
  // drives every e2e project in parallel, raises it.
  RATE_LIMIT_SCALE: z.coerce.number().min(1).max(1000).default(1),
  // S2: IndexNow (Bing, Yandex, Seznam…) is told when public plots appear, change or go. The key is generated on the
  // server (openssl rand -hex 16) and served at /indexnow-key.txt by the web app; unset = no pings.
  INDEXNOW_KEY: z.string().regex(/^[A-Za-z0-9-]{8,128}$/).optional().or(z.literal('').transform(() => undefined)),
  INDEXNOW_ENDPOINT: z.string().url().default('https://api.indexnow.org/indexnow'),
  // Sign-in endpoints per IP per minute. Keep the default in production; the CI test stack signs in many players from one IP.
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(10),
  // Daily caps on sign-in / claim code e-mails (playbook: stop bots using the code form to e-mail strangers). The
  // per-minute limit alone allows ~14,000 mails a day from one IP. Over the per-address cap the visitor sees a 429;
  // over the per-IP or site-wide cap the request answers ok but no mail is sent (so a script learns nothing).
  // Each cap is multiplied by RATE_LIMIT_SCALE, which the CI test stack raises. 0 = no cap.
  AUTH_CODES_PER_EMAIL_PER_DAY: z.coerce.number().int().min(0).max(100000).default(6),
  AUTH_CODES_PER_IP_PER_DAY: z.coerce.number().int().min(0).max(100000).default(20),
  AUTH_CODES_PER_DAY_TOTAL: z.coerce.number().int().min(0).max(1000000).default(300),
  // Wrong guesses per address per UTC day (OTP attempt cap). MAX_ATTEMPTS=5 per code is not enough on its own:
  // with 6 codes a day that is still 30 guesses, spread over as many IPs as an attacker likes. After this many
  // wrong codes for one address in a UTC day, every open code for it is voided and no code is accepted until midnight.
  // Wrong passwords get their own cap; the emailed code still works for the real owner. Not scaled by RATE_LIMIT_SCALE.
  AUTH_WRONG_CODES_PER_EMAIL_PER_DAY: z.coerce.number().int().min(1).max(1000).default(5),
  AUTH_WRONG_PASSWORDS_PER_EMAIL_PER_DAY: z.coerce.number().int().min(1).max(1000).default(10),
});

export type Config = z.infer<typeof schema>;

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${issues}`);
  }
  const c = parsed.data;
  c.APP_URL = c.APP_URL.replace(/\/+$/, '');
  c.API_URL = (c.API_URL || `${c.APP_URL}/api`).replace(/\/+$/, '');
  applyBrandDefaults(c);
  if (c.NODE_ENV === 'test') c.DATABASE_URL = c.DATABASE_URL_TEST;
  if (c.NODE_ENV === 'production' && c.APP_ENV === 'development') {
    // A production build that doesn't say what it is gets the safe answer: production rules (no fake checkout,
    // no on-screen codes). Staging must say APP_ENV=staging to get its test conveniences.
    console.warn('[config] NODE_ENV=production without APP_ENV: treating as APP_ENV=production. Set APP_ENV=staging on staging.');
    c.APP_ENV = 'production';
  }
  if (c.APP_ENV === 'production') {
    if (c.DEV_CODE_ECHO === 'true') throw new Error('DEV_CODE_ECHO=true is not allowed when APP_ENV=production');
    c.PAYMENTS_MOCK = false; // real money only
  }
  if (c.NODE_ENV === 'production') {
    if (/\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(c.APP_URL) || /\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(c.API_URL)) {
      throw new Error('APP_URL / API_URL must be the public https origin in production, not localhost');
    }
    if (c.SESSION_SECRET === 'dev-only-insecure-secret') throw new Error('SESSION_SECRET must be set in production');
  }
  for (const p of stripeProblems(c)) console.warn(`[config] STRIPE: ${p}`);
  const sender = senderDomainProblem(c);
  if (sender) console.warn(`[config] EMAIL: ${sender}`);
  return c;
}

/**
 * GL1: addresses derived from the brand and the production domain unless set: noreply@ for sending (GL5), hello@ for
 * contact, admin@ for the seeded admin. A domain switch changes PRODUCTION_DOMAIN (and APP_URL) only.
 */
export function applyBrandDefaults(c: Pick<Config, 'APP_NAME' | 'PRODUCTION_DOMAIN' | 'MAIL_FROM' | 'CONTACT_EMAIL' | 'SEED_ADMIN_EMAIL' | 'GEOCODER_USER_AGENT'> & Partial<Pick<Config, 'MAIL_REPLY_TO'>>) {
  const domain = c.PRODUCTION_DOMAIN;
  c.MAIL_FROM ||= `${c.APP_NAME} <noreply@${domain}>`;
  c.CONTACT_EMAIL ||= `hello@${domain}`;
  c.SEED_ADMIN_EMAIL ||= `admin@${domain}`;
  // GL5: replies to noreply@ go to the support inbox (Cloudflare Email Routing forwards it).
  c.MAIL_REPLY_TO ||= `support@${domain}`;
  c.GEOCODER_USER_AGENT ||= `${c.APP_NAME}/2.0 (${c.CONTACT_EMAIL})`;
  return c;
}

/** GL5: on production, mail should come from the project's own domain (noreply@<PRODUCTION_DOMAIN>). */
export function senderDomainProblem(c: Pick<Config, 'APP_ENV' | 'MAIL_FROM' | 'PRODUCTION_DOMAIN'>): string | null {
  if (c.APP_ENV !== 'production') return null;
  const d = c.MAIL_FROM.match(/@([^>\s]+)/)?.[1]?.toLowerCase();
  if (!d || d === c.PRODUCTION_DOMAIN || d.endsWith(`.${c.PRODUCTION_DOMAIN}`)) return null;
  return `Mail is sent from ${d}, not ${c.PRODUCTION_DOMAIN}. Fine while ${c.PRODUCTION_DOMAIN} is being verified; then set MAIL_FROM to noreply@${c.PRODUCTION_DOMAIN} (docs/golive/MANUAL-STEPS.md → Email; npm run email:check).`;
}

/** The public site's canonical origin: www.<PRODUCTION_DOMAIN> in production when APP_URL is the bare domain. */
export function publicSiteUrl(c: Pick<Config, 'APP_URL' | 'APP_ENV' | 'PRODUCTION_DOMAIN'> = config): string {
  const u = new URL(c.APP_URL);
  if (c.APP_ENV === 'production' && u.hostname === c.PRODUCTION_DOMAIN) u.hostname = `www.${c.PRODUCTION_DOMAIN}`;
  return u.toString().replace(/\/$/, '');
}

export const config = load();

export const companyLandEnabled = () => config.COMPANY_LAND_ENABLED === 'true' || (config.COMPANY_LAND_ENABLED === 'auto' && (config.APP_ENV === 'production' || config.APP_ENV === 'staging'));

type Policy = Pick<Config, 'APP_ENV' | 'SMTP_HOST' | 'STRIPE_SECRET_KEY' | 'PAYMENTS_MOCK' | 'DEV_CODE_ECHO'>;


/**
 * Fake checkout: only without Stripe keys, only when PAYMENTS_MOCK is on, and never when APP_ENV=production.
 * Keyed on APP_ENV (not NODE_ENV) so staging, which runs a production build, can still be tested end to end.
 */
export const allowPaymentsMock = (c: Policy) => !c.STRIPE_SECRET_KEY && c.PAYMENTS_MOCK && c.APP_ENV !== 'production';
export const paymentsMock = () => allowPaymentsMock(config);

/** Live or test mode, from the secret key's prefix (sk_/rk_ live or test). Never logs the key. */
// Function declarations (hoisted): load() above calls them before this point in the file.
export function stripeModeFor(key: string | undefined): 'live' | 'test' | 'none' {
  return !key ? 'none' : /^(sk|rk)_live_/.test(key) ? 'live' : 'test';
}
export const stripeMode = () => stripeModeFor(config.STRIPE_SECRET_KEY);

/** Problems with the Stripe setup for this environment (shown to admins; a test key on production blocks checkout). */
export function stripeProblems(c: Pick<Config, 'APP_ENV' | 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET'> & Partial<Pick<Config, 'STRIPE_PUBLISHABLE_KEY'>> = config): string[] {
  const out: string[] = [];
  const mode = stripeModeFor(c.STRIPE_SECRET_KEY);
  if (c.APP_ENV === 'production' && mode === 'test') out.push('A Stripe TEST key is set on production: checkout is refused until STRIPE_SECRET_KEY is a live key (sk_live_… or rk_live_…).');
  if (c.APP_ENV !== 'production' && mode === 'live') out.push(`A Stripe LIVE key is set on ${c.APP_ENV}: real cards would be charged here.`);
  if (mode !== 'none' && !c.STRIPE_WEBHOOK_SECRET) out.push('STRIPE_WEBHOOK_SECRET is missing: payments would succeed in Stripe but never be delivered here.');
  if (c.STRIPE_WEBHOOK_SECRET && !c.STRIPE_WEBHOOK_SECRET.startsWith('whsec_')) out.push('STRIPE_WEBHOOK_SECRET does not look like a webhook signing secret (whsec_…).');
  // GL4: the publishable key must be the same mode (and account) as the secret key.
  const pk = c.STRIPE_PUBLISHABLE_KEY;
  if (pk && !/^pk_(live|test)_/.test(pk)) out.push('STRIPE_PUBLISHABLE_KEY does not look like a publishable key (pk_live_… or pk_test_…).');
  if (pk && mode !== 'none' && !pk.startsWith(`pk_${mode}_`)) out.push(`STRIPE_PUBLISHABLE_KEY is a ${pk.startsWith('pk_live_') ? 'live' : 'test'} key but STRIPE_SECRET_KEY is a ${mode} key: they must be the same mode, from the same account.`);
  return out;
}
/** Checkout must never run on production with a test key (orders would "succeed" without real money). */
export const stripeTestKeyOnProduction = () => config.APP_ENV === 'production' && stripeMode() === 'test';

/** Whether anything can be bought. `auto` means: not in production (go-live runs without payments first). */
export const paidCheckoutFor = (c: Pick<Config, 'APP_ENV' | 'PAID_CHECKOUT_ENABLED'>) =>
  c.PAID_CHECKOUT_ENABLED === 'true' || (c.PAID_CHECKOUT_ENABLED === 'auto' && c.APP_ENV !== 'production');
export const paidCheckout = () => paidCheckoutFor(config);

/** Whether unverified showcase locations stay off the public map (and lists, search, sitemaps). */
export const showcaseLocationCheck = () => config.SHOWCASE_REQUIRE_LOCATION_CHECK === 'true' || (config.SHOWCASE_REQUIRE_LOCATION_CHECK === 'auto' && config.APP_ENV === 'production');

/** Which email provider is active: Resend if keyed, else SMTP, else log-only. */
export const emailProviderFor = (c: Pick<Config, 'RESEND_API_KEY' | 'SMTP_HOST'>): 'resend' | 'smtp' | 'log' => (c.RESEND_API_KEY ? 'resend' : c.SMTP_HOST ? 'smtp' : 'log');
export const emailProvider = () => emailProviderFor(config);

/** Show sign-in codes on screen when email can't be sent (no provider) outside production. */
export const allowDevCodeEcho = (c: Policy & Partial<Pick<Config, 'RESEND_API_KEY'>>) => {
  if (c.APP_ENV === 'production' || c.DEV_CODE_ECHO === 'false') return false;
  return c.DEV_CODE_ECHO === 'true' || emailProviderFor({ RESEND_API_KEY: c.RESEND_API_KEY, SMTP_HOST: c.SMTP_HOST }) === 'log';
};
export const devCodeEcho = () => allowDevCodeEcho(config);

export const textProvider = (): 'anthropic' | 'openai' | 'gemini' | 'heuristic' => {
  if (config.AI_TEXT_PROVIDER) return config.AI_TEXT_PROVIDER;
  if (config.ANTHROPIC_API_KEY) return 'anthropic';
  if (config.OPENAI_API_KEY) return 'openai';
  if (config.GEMINI_API_KEY) return 'gemini';
  return 'heuristic';
};

export const moderationProvider = (): 'openai' | 'anthropic' | 'heuristic' => {
  if (config.AI_MODERATION_PROVIDER) return config.AI_MODERATION_PROVIDER;
  if (config.OPENAI_API_KEY) return 'openai';
  if (config.ANTHROPIC_API_KEY) return 'anthropic';
  return 'heuristic';
};

/** The Stripe account name the keys must belong to: STRIPE_ACCOUNT_NAME, or APP_NAME when that is empty. */
export function stripeAccountName(c: Pick<Config, 'STRIPE_ACCOUNT_NAME' | 'APP_NAME'> = config): string {
  return c.STRIPE_ACCOUNT_NAME || c.APP_NAME;
}

/** 2 Dec 2026: FlatMeta's live Stripe portal configuration (not a secret). */
export const DEFAULT_PORTAL_CONFIGURATION = 'bpc_1Ui75yAbhdFhpdcbgp4I6R8h';
/** The portal configuration to pass to Stripe: STRIPE_PORTAL_CONFIGURATION, else the default with a live key. */
export function portalConfiguration(c: Pick<Config, 'STRIPE_PORTAL_CONFIGURATION' | 'STRIPE_SECRET_KEY'> = config): string | undefined {
  if (c.STRIPE_PORTAL_CONFIGURATION) return c.STRIPE_PORTAL_CONFIGURATION;
  return stripeModeFor(c.STRIPE_SECRET_KEY) === 'live' ? DEFAULT_PORTAL_CONFIGURATION : undefined;
}
