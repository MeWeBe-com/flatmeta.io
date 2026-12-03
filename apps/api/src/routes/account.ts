/**
 * Account security by email (3 Dec 2026 email audit):
 * - Forgot password: POST /v1/auth/password-reset emails a one-time link (1 hour). The answer is the same whether or
 *   not an account uses the address; requests are rate-limited per IP and per address. Setting the new password
 *   signs out every device.
 * - Change email: POST /v1/me/email needs the current password (or, for accounts without one, a code emailed to the
 *   current address), then a link sent to the NEW address confirms it. On confirmation the old address is told, and
 *   every device is signed out.
 * Every email here uses fixed wording (templates.ts): no name, no typed text, never the other address.
 */
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { App } from '../app.js';
import { config } from '../config.js';
import { db, schema } from '../db/client.js';
import { sendEmail, templates } from '../email/index.js';
import { requireUser, SESSION_COOKIE } from '../lib/auth.js';
import { assertGuessesLeft, codeMailAllowed, recordWrongGuess } from '../lib/caps.js';
import { hashPassword, hashToken, randomToken, verifyPassword } from '../lib/crypto.js';
import { badRequest, tooMany } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { consumeCode } from './auth.js';

export const TOKEN_TTL_MS = 60 * 60_000;
/** Per address and hour: at most this many reset links (or email-change links per account). */
export const LINKS_PER_HOUR = 3;
type Purpose = 'password_reset' | 'email_change';

async function recentLinks(userId: string, purpose: Purpose): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.accountTokens)
    .where(and(eq(schema.accountTokens.userId, userId), eq(schema.accountTokens.purpose, purpose), gt(schema.accountTokens.createdAt, new Date(Date.now() - 60 * 60_000))));
  return row?.n ?? 0;
}

async function issueToken(userId: string, purpose: Purpose, newEmail: string | null = null): Promise<string> {
  const token = randomToken(32);
  await db.insert(schema.accountTokens).values({ userId, purpose, tokenHash: hashToken(token), newEmail, expiresAt: new Date(Date.now() + TOKEN_TTL_MS) });
  return token;
}

/** Marks the link used and returns it, or null when it is unknown, used or expired. Atomic: a link works once. */
async function takeToken(token: string, purpose: Purpose) {
  const [row] = await db
    .update(schema.accountTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.accountTokens.tokenHash, hashToken(token)), eq(schema.accountTokens.purpose, purpose), isNull(schema.accountTokens.usedAt), gt(schema.accountTokens.expiresAt, new Date())))
    .returning();
  return row ?? null;
}

/** Voids every other open link of this kind for the account. */
async function voidOpenTokens(userId: string, purpose: Purpose) {
  await db.update(schema.accountTokens).set({ usedAt: new Date() }).where(and(eq(schema.accountTokens.userId, userId), eq(schema.accountTokens.purpose, purpose), isNull(schema.accountTokens.usedAt)));
}

/** Signs the account out everywhere (every session row goes). */
export async function signOutEverywhere(userId: string) {
  await db.delete(schema.sessions).where(eq(schema.sessions.userId, userId));
}

const password = z.string().min(10).max(200);
const token = z.string().min(20).max(200);

export default async function accountRoutes(app: App) {
  // 5 a minute per IP in production; RATE_LIMIT_SCALE raises it only on the CI test stack (many tests, one IP).
  const strict = { rateLimit: { max: 5 * config.RATE_LIMIT_SCALE, timeWindow: '1 minute' } };

  app.post(
    '/v1/auth/password-reset',
    {
      config: strict,
      schema: { tags: ['auth'], summary: 'Email a one-time password reset link (same answer whether or not the account exists)', body: z.object({ email: z.email().max(200) }) },
    },
    async (req) => {
      const normal = req.body.email.trim().toLowerCase();
      // The same daily per-address / per-IP / site-wide caps as sign-in codes; counted for every address, so they
      // reveal nothing about which addresses have accounts.
      // Over the daily per-address cap (it throws 429): say ok, send nothing.
      const allowed = await codeMailAllowed(normal, req.ip).catch(() => false);
      const [u] = await db.select({ id: schema.users.id, bannedAt: schema.users.bannedAt }).from(schema.users).where(eq(schema.users.email, normal));
      if (allowed && u && !u.bannedAt && (await recentLinks(u.id, 'password_reset')) < LINKS_PER_HOUR) {
        const t = await issueToken(u.id, 'password_reset');
        await sendEmail(normal, templates.passwordReset(t)).catch((err) => logger.warn({ err: String(err).slice(0, 200) }, 'reset email not sent'));
      }
      return { ok: true, message: 'If an account uses that address, we emailed it a link to reset the password. The link works for 1 hour.' };
    },
  );

  app.post(
    '/v1/auth/password-reset/confirm',
    { config: strict, schema: { tags: ['auth'], summary: 'Set a new password with the emailed link; signs out every device', body: z.object({ token, password }) } },
    async (req, reply) => {
      const row = await takeToken(req.body.token, 'password_reset');
      if (!row) throw badRequest('This reset link is wrong, used or expired. Ask for a new one.');
      const [u] = await db.select().from(schema.users).where(eq(schema.users.id, row.userId));
      if (!u || u.bannedAt) throw badRequest('This reset link is wrong, used or expired. Ask for a new one.');
      await db.update(schema.users).set({ passwordHash: await hashPassword(req.body.password), updatedAt: new Date() }).where(eq(schema.users.id, u.id));
      await voidOpenTokens(u.id, 'password_reset');
      await signOutEverywhere(u.id);
      reply.clearCookie(SESSION_COOKIE, { path: '/', domain: config.COOKIE_DOMAIN });
      await sendEmail(u.email, templates.passwordChanged()).catch(() => undefined);
      return { ok: true, message: 'Password changed. Every device was signed out: sign in again with your new password.' };
    },
  );

  app.post(
    '/v1/me/email',
    {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Change my email: needs my current password (or a code sent to my current address); a link sent to the new address confirms it',
        body: z.object({ email: z.email().max(200), current: z.string().max(200).optional(), code: z.string().regex(/^\d{6}$/).optional() }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
      const next = req.body.email.trim().toLowerCase();
      if (next === row!.email.toLowerCase()) throw badRequest('That is already your email address.');
      if (row!.passwordHash) {
        await assertGuessesLeft('password', row!.email);
        if (!req.body.current || !(await verifyPassword(req.body.current, row!.passwordHash))) {
          await recordWrongGuess('password', row!.email);
          throw badRequest('Your current password is wrong.');
        }
      } else if (!req.body.code || !(await consumeCode(row!.email, req.body.code, 'login'))) {
        throw badRequest('Ask for a code to your current email address and enter it to confirm it is you.');
      }
      if ((await recentLinks(user.id, 'email_change')) >= LINKS_PER_HOUR) throw tooMany('You asked to change your email several times in the last hour. Try again later.');
      if (!(await codeMailAllowed(next, req.ip))) return { ok: true, pending: true };
      const [taken] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, next));
      // Same answer either way, so this can't be used to find out which addresses have accounts.
      if (taken) {
        await db.insert(schema.accountTokens).values({ userId: user.id, purpose: 'email_change', tokenHash: hashToken(randomToken(32)), newEmail: null, expiresAt: new Date(), usedAt: new Date() }); // counts toward the hourly limit
        await sendEmail(next, templates.emailChangeTaken()).catch(() => undefined);
      } else {
        await voidOpenTokens(user.id, 'email_change');
        await sendEmail(next, templates.emailChangeConfirm(await issueToken(user.id, 'email_change', next))).catch(() => undefined);
      }
      return { ok: true, pending: true, message: 'We emailed a link to the new address. Open it within 1 hour to finish the change.' };
    },
  );

  app.post(
    '/v1/auth/email-change/confirm',
    { config: strict, schema: { tags: ['auth'], summary: 'Confirm a new email address with the emailed link; tells the old address and signs out every device', body: z.object({ token }) } },
    async (req, reply) => {
      const row = await takeToken(req.body.token, 'email_change');
      if (!row?.newEmail) throw badRequest('This link is wrong, used or expired. Change your email again from Settings.');
      const [u] = await db.select().from(schema.users).where(eq(schema.users.id, row.userId));
      if (!u || u.bannedAt) throw badRequest('This link is wrong, used or expired. Change your email again from Settings.');
      const old = u.email;
      try {
        await db.update(schema.users).set({ email: row.newEmail, updatedAt: new Date() }).where(eq(schema.users.id, u.id));
      } catch {
        throw badRequest('That address now has its own account, so it cannot be used. Nothing changed.');
      }
      await voidOpenTokens(u.id, 'email_change');
      await voidOpenTokens(u.id, 'password_reset'); // links sent to the old address stop working
      await signOutEverywhere(u.id);
      reply.clearCookie(SESSION_COOKIE, { path: '/', domain: config.COOKIE_DOMAIN });
      await sendEmail(old, templates.emailChanged()).catch(() => undefined);
      return { ok: true, message: 'Your email address is changed. Every device was signed out: sign in with the new address.' };
    },
  );
}
