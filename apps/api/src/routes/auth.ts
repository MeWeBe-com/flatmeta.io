import { sendWelcome } from '../services/onboarding.js';
import { attachReferrer } from '../services/referrals.js';
import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { App } from '../app.js';
import { config, devCodeEcho, publicSiteUrl } from '../config.js';
import { logger } from '../lib/logger.js';
import { db, schema } from '../db/client.js';
import { createSession, destroySession, requireUser, SESSION_COOKIE } from '../lib/auth.js';
import { sendEmail, templates } from '../email/index.js';
import { hashPassword, hashToken, randomToken, safeEqual, sixDigitCode, verifyPassword } from '../lib/crypto.js';
import { badRequest, tooMany } from '../lib/errors.js';
import { sendCodeEmail } from '../lib/mail.js';
import { cleanPath, cleanSourceTag, findOrCreateUser, userCount } from '../lib/users.js';
import { unlock } from '../game/engine.js';
import { privateUser } from './views.js';
import { assertGuessesLeft, codeMailAllowed, recordWrongGuess } from '../lib/caps.js';

const CODE_TTL_MIN = 15;
const MAX_ATTEMPTS = 5;

/**
 * Issues a 6-digit code by email. Returns the code only in dev when no SMTP is configured.
 * `orgName` is kept for callers but never goes into the email (fixed wording, templates.ts).
 */
export async function issueCode(email: string, purpose: 'login' | 'claim', ref?: string, orgName?: string, ip?: string): Promise<string | undefined> {
  const normal = email.trim().toLowerCase();
  const recent = await db
    .select({ id: schema.loginCodes.id })
    .from(schema.loginCodes)
    .where(and(eq(schema.loginCodes.email, normal), gt(schema.loginCodes.createdAt, new Date(Date.now() - 15 * 60_000))));
  if (recent.length >= 5) throw tooMany('Too many codes requested for this email. Wait 15 minutes and try again.');
  // Daily caps (lib/caps.ts): over the per-IP or site-wide cap nothing is stored or sent, and the caller still says ok.
  if (!(await codeMailAllowed(normal, ip))) return undefined;
  const code = sixDigitCode();
  await db.insert(schema.loginCodes).values({
    email: normal,
    codeHash: hashToken(`${normal}:${code}`),
    purpose,
    ref: ref ?? null,
    expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000),
  });
  await sendCodeEmail(normal, code, purpose);
  if (devCodeEcho()) {
    logger.warn({ email: normal }, `Sign-in code for ${normal}: ${code} (shown on screen because email is not configured; APP_ENV=${config.APP_ENV})`);
    return code;
  }
  return undefined;
}

/** Verifies and consumes the newest code for an email. */
export async function consumeCode(email: string, code: string, purpose: 'login' | 'claim', ref?: string): Promise<boolean> {
  const normal = email.trim().toLowerCase();
  const [row] = await db
    .select()
    .from(schema.loginCodes)
    .where(
      and(
        eq(schema.loginCodes.email, normal),
        eq(schema.loginCodes.purpose, purpose),
        isNull(schema.loginCodes.consumedAt),
        gt(schema.loginCodes.expiresAt, new Date()),
        ...(ref ? [eq(schema.loginCodes.ref, ref)] : []),
      ),
    )
    .orderBy(desc(schema.loginCodes.createdAt))
    .limit(1);
  if (!row) return false;
  if (row.attempts >= MAX_ATTEMPTS) return false;
  // Per-address daily cap on wrong codes, across all IPs (lib/caps.ts). Checked before the code is compared.
  await assertGuessesLeft('code', normal);
  const ok = safeEqual(row.codeHash, hashToken(`${normal}:${code.trim()}`));
  await db
    .update(schema.loginCodes)
    .set(ok ? { consumedAt: sql`now()` } : { attempts: sql`${schema.loginCodes.attempts} + 1` })
    .where(eq(schema.loginCodes.id, row.id));
  if (!ok && (await recordWrongGuess('code', normal))) {
    // Day's allowance used up: void every open code for this address (any purpose), so none can be guessed later today.
    await db
      .update(schema.loginCodes)
      .set({ attempts: MAX_ATTEMPTS })
      .where(and(eq(schema.loginCodes.email, normal), isNull(schema.loginCodes.consumedAt)));
  }
  return ok;
}

/** Google sends people back here; it must be one of the OAuth client's "Authorized redirect URIs". */
export const googleRedirectUri = () => `${publicSiteUrl()}/api/v1/auth/google/callback`;

/**
 * Swaps a Google authorization code for an access token. On failure, `error` is Google's own code: invalid_client
 * (the client ID and secret don't match), invalid_grant (the code is wrong, used or expired), redirect_uri_mismatch,
 * unauthorized_client …, or "network". Used by the callback and by scripts/google-check.ts.
 */
export async function exchangeGoogleCode(code: string): Promise<{ ok: true; accessToken: string } | { ok: false; status: number; error: string; description?: string }> {
  let res: Response;
  try {
    res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: config.GOOGLE_CLIENT_ID ?? '', client_secret: config.GOOGLE_CLIENT_SECRET ?? '', redirect_uri: googleRedirectUri(), grant_type: 'authorization_code' }),
    });
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (res.ok && body.access_token) return { ok: true, accessToken: body.access_token };
  return { ok: false, status: res.status, error: String(body.error ?? `http_${res.status}`).replace(/[^a-z_0-9]/gi, '').slice(0, 40), description: body.error_description?.slice(0, 200) };
}

/** Sign-up source carried through the Google round trip: f = page signed up on, lp = first page, src = source tag. */
export interface OauthMeta {
  f: string | null;
  lp: string | null;
  src: string | null;
  ref: string | null;
}
const EMPTY_META: OauthMeta = { f: null, lp: null, src: null, ref: null };

/** "m." + base64url(JSON), so it never contains the "|" separator. */
export function encodeOauthMeta(meta: OauthMeta): string {
  return `m.${Buffer.from(JSON.stringify(meta)).toString('base64url')}`;
}

/**
 * fm_oauth = "state|m.<meta>|next". A cookie set before this change ("state|next", alive for 10 minutes at most) still
 * works: no meta, same next. Everything read back is cleaned again, since the cookie is only as trusted as the browser.
 */
export function parseOauthCookie(raw: string | undefined): { state: string; meta: OauthMeta; next: string } {
  const parts = (raw ?? '').split('|');
  const state = parts[0] ?? '';
  if (!parts[1]?.startsWith('m.')) return { state, meta: EMPTY_META, next: parts.slice(1).join('|') };
  let meta = EMPTY_META;
  try {
    const m = JSON.parse(Buffer.from(parts[1].slice(2), 'base64url').toString('utf8')) as Partial<Record<keyof OauthMeta, unknown>>;
    const s = (v: unknown) => (typeof v === 'string' ? v : null);
    const ref = s(m.ref);
    meta = { f: cleanPath(s(m.f)), lp: cleanPath(s(m.lp)), src: cleanSourceTag(s(m.src)), ref: ref && /^[a-z0-9]{8}$/.test(ref) ? ref : null };
  } catch {
    /* a damaged cookie only loses the source, never the sign-in */
  }
  return { state, meta, next: parts.slice(2).join('|') };
}

export default async function authRoutes(app: App) {
  // S6: sign-in endpoints (and the Google redirect hops) are never indexed, wherever a crawler finds a link to them.
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/v1/auth/')) reply.header('x-robots-tag', 'noindex, nofollow');
  });
  const strict = { rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' } };

  app.post(
    '/v1/auth/request-code',
    {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Email a 6-digit sign-in code',
        body: z.object({ email: z.email().max(200) }),
      },
    },
    async (req) => {
      const devCode = await issueCode(req.body.email, 'login', undefined, undefined, req.ip);
      return { ok: true, ...(devCode ? { devCode } : {}) };
    },
  );

  app.post(
    '/v1/auth/verify-code',
    {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Sign in (or sign up) with the emailed code; sets the session cookie',
        body: z.object({
          email: z.email().max(200),
          code: z.string().regex(/^\d{6}$/),
          displayName: z.string().min(2).max(40).optional(),
          countryHint: z.string().length(2).optional(),
          ref: z.string().max(16).optional(), // G11: a friend's referral code, remembered from ?ref=
          // Sign-up source: kept only when this creates the account; anything malformed is dropped, never an error.
          signupFrom: z.string().max(400).optional(),
          landingPath: z.string().max(400).optional(),
          landingSource: z.string().max(120).optional(),
        }),
      },
    },
    async (req, reply) => {
      const ok = await consumeCode(req.body.email, req.body.code, 'login');
      if (!ok) throw badRequest('That code is wrong or has expired. Request a new one.');
      const country = req.body.countryHint ?? (req.headers['cf-ipcountry'] as string | undefined) ?? null;
      const source = { signupFrom: req.body.signupFrom, landingPath: req.body.landingPath, landingSource: req.body.landingSource };
      const { user, isNew } = await findOrCreateUser(req.body.email, { displayName: req.body.displayName, homeCountry: country, source });
      if (user.bannedAt) throw badRequest('This account is suspended.');
      if (isNew && (await userCount()) <= 10_000) await unlock(user.id, 'founder');
      if (isNew && req.body.ref) await attachReferrer(user, req.body.ref).catch(() => false);
      if (isNew) void sendWelcome(user); // R3e
      await createSession(user.id, req, reply);
      const [fresh] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
      return { user: privateUser(fresh!), isNew };
    },
  );

  app.post(
    '/v1/auth/password-login',
    {
      config: { rateLimit: { max: 8 * config.RATE_LIMIT_SCALE, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        summary: 'Sign in with email and password (only for accounts that set one; the email code always works)',
        body: z.object({ email: z.email().max(200), password: z.string().min(1).max(200) }),
      },
    },
    async (req, reply) => {
      const normal = req.body.email.trim().toLowerCase();
      await assertGuessesLeft('password', normal); // per-address daily cap on wrong passwords, across all IPs
      const [u] = await db.select().from(schema.users).where(eq(schema.users.email, normal));
      const ok = await verifyPassword(req.body.password, u?.passwordHash);
      if (!ok) await recordWrongGuess('password', normal);
      if (!u || !ok || u.bannedAt) throw badRequest('Email or password is wrong. You can always sign in with an emailed code instead.');
      await createSession(u.id, req, reply);
      return { user: privateUser(u), isNew: false };
    },
  );

  app.put(
    '/v1/me/password',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        summary: 'Set, change or remove my password. Changing needs the current password; setting the first one needs a fresh emailed code.',
        body: z.object({
          password: z.string().min(10).max(200).nullable(),
          current: z.string().max(200).optional(),
          code: z.string().regex(/^\d{6}$/).optional(),
        }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
      if (row!.passwordHash) {
        if (!req.body.current || !(await verifyPassword(req.body.current, row!.passwordHash))) throw badRequest('Your current password is wrong.');
      } else if (req.body.password !== null) {
        if (!req.body.code || !(await consumeCode(row!.email, req.body.code, 'login'))) throw badRequest('Request a sign-in code and enter it to set your first password.');
      }
      const passwordHash = req.body.password === null ? null : await hashPassword(req.body.password);
      await db.update(schema.users).set({ passwordHash, updatedAt: new Date() }).where(eq(schema.users.id, user.id));
      // Email audit (3 Dec 2026): any password change signs out every OTHER device (this one stays signed in), voids
      // open reset links, and tells the account's address in fixed words.
      const current = req.cookies[SESSION_COOKIE];
      await db.delete(schema.sessions).where(and(eq(schema.sessions.userId, user.id), ...(current ? [ne(schema.sessions.tokenHash, hashToken(current))] : [])));
      await db.update(schema.accountTokens).set({ usedAt: new Date() }).where(and(eq(schema.accountTokens.userId, user.id), eq(schema.accountTokens.purpose, 'password_reset'), isNull(schema.accountTokens.usedAt)));
      await sendEmail(row!.email, templates.passwordChanged()).catch(() => undefined);
      return { ok: true, hasPassword: !!passwordHash };
    },
  );

  app.post('/v1/auth/logout', { schema: { tags: ['auth'], summary: 'Sign out' } }, async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  // ── Optional Google sign-in ──
  if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) {
    // 30 Nov 2026: built from the canonical site (www.<domain> in production), not APP_URL. With APP_URL on the bare
    // domain, Google sent people back to https://flatmeta.io/..., one extra 301 (Cloudflare) before the API saw them.
    const site = publicSiteUrl();
    const redirectUri = googleRedirectUri();
    const googleStart = z.object({
      next: z.string().optional(),
      // Sign-up source and a friend's referral code ride along in the existing fm_oauth cookie (no new cookie).
      lp: z.string().max(400).optional(),
      src: z.string().max(120).optional(),
      ref: z.string().max(16).optional(),
    });
    app.get('/v1/auth/google', { schema: { tags: ['auth'], summary: 'Start Google sign-in', querystring: googleStart } }, async (req, reply) => {
      const state = randomToken(16);
      const next = req.query.next ?? '/';
      const meta = encodeOauthMeta({
        f: cleanPath(next),
        lp: cleanPath(req.query.lp),
        src: cleanSourceTag(req.query.src),
        ref: req.query.ref && /^[a-z0-9]{8}$/.test(req.query.ref) ? req.query.ref : null,
      });
      reply.setCookie('fm_oauth', `${state}|${meta}|${next}`, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.COOKIE_SECURE, maxAge: 600 });
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: config.GOOGLE_CLIENT_ID!,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account',
      }).toString();
      return reply.redirect(url.toString());
    });

    app.get(
      '/v1/auth/google/callback',
      { schema: { hide: true, querystring: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }) } },
      async (req, reply) => {
        const { state, meta, next } = parseOauthCookie(req.cookies.fm_oauth);
        // Every way this can fail says why: in the API log (pm2 logs) and as ?reason= on /login. Never a secret or a code.
        const fail = (reason: string, detail?: Record<string, unknown>) => {
          req.log.warn({ reason, ...detail }, 'google sign-in failed');
          return reply.redirect(`${site}/login?error=google&reason=${encodeURIComponent(reason)}`);
        };
        if (req.query.error) return fail(`google_${req.query.error.replace(/[^a-z_]/gi, '').slice(0, 40)}`); // e.g. access_denied
        if (!req.query.code) return fail('no_code');
        if (!state) return fail('no_state_cookie');
        if (state !== req.query.state) return fail('state_mismatch');
        const token = await exchangeGoogleCode(req.query.code);
        if (!token.ok) return fail(`token_${token.error}`, { status: token.status, description: token.description });
        const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${token.accessToken}` } });
        if (!infoRes.ok) return fail('userinfo', { status: infoRes.status });
        const info = (await infoRes.json()) as { email?: string; email_verified?: boolean; name?: string; picture?: string };
        if (!info.email) return fail('no_email');
        if (!info.email_verified) return fail('email_not_verified');
        const source = { signupFrom: meta.f, landingPath: meta.lp, landingSource: meta.src };
        const { user, isNew } = await findOrCreateUser(info.email, { displayName: info.name, source });
        if (isNew && meta.ref) await attachReferrer(user, meta.ref).catch(() => false); // G11 now works for Google sign-ups too
        if (isNew && info.picture) await db.update(schema.users).set({ avatarUrl: info.picture }).where(eq(schema.users.id, user.id));
        if (isNew && (await userCount()) <= 10_000) await unlock(user.id, 'founder');
        if (isNew) void sendWelcome(user); // R3e
        await createSession(user.id, req, reply);
        reply.clearCookie('fm_oauth', { path: '/' });
        const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
        return reply.redirect(`${site}${safeNext}`);
      },
    );
  }
}
