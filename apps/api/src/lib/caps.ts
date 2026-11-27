import { HttpError } from './errors.js';
import { config } from '../config.js';
import { hashToken } from './crypto.js';
import { logger } from './logger.js';
import { key, redis } from './redis.js';
import { dayKey } from '../game/dates.js';

/**
 * A per-user daily cap on top of the per-minute rate limits (G7): plot edits, image uploads… Counts in Redis until
 * the end of the UTC day. Throws 429 with a friendly message once the cap is reached.
 */
export async function dailyCap(userId: string, kind: string, max: number, what: string): Promise<void> {
  const k = key('cap', kind, userId, dayKey());
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, 26 * 3600);
  if (n > max) throw new HttpError(429, 'daily_limit', `You've reached today's limit of ${max} ${what}. It resets at midnight UTC.`);
}

/**
 * Daily caps on code e-mails (sign-in and brand-claim codes). Returns true when the mail may be sent.
 * - Per address: throws a friendly 429 (a real person who asked six times today needs to know).
 * - Per IP and site-wide: returns false, so the caller answers "ok" without sending (a script learns nothing).
 * Keys hold SHA-256 hashes, never the address or IP. Off in unit tests; a Redis error lets the mail through
 * (the per-minute limit and the 5-per-15-minutes rule in issueCode still apply).
 */
export async function codeMailAllowed(email: string, ip: string | undefined): Promise<boolean> {
  if (config.NODE_ENV === 'test') return true;
  const scale = config.RATE_LIMIT_SCALE;
  const day = dayKey();
  const bump = async (k: string) => {
    const n = await redis.incr(k);
    if (n === 1) await redis.expire(k, 26 * 3600);
    return n;
  };
  try {
    const perEmail = config.AUTH_CODES_PER_EMAIL_PER_DAY * scale;
    if (perEmail > 0 && (await bump(key('cap', 'code-email', hashToken(email), day))) > perEmail) {
      throw new HttpError(429, 'daily_limit', "You've asked for a lot of codes today. Use the newest code we sent, or try again tomorrow.");
    }
    const perIp = config.AUTH_CODES_PER_IP_PER_DAY * scale;
    if (perIp > 0 && ip && (await bump(key('cap', 'code-ip', hashToken(ip), day))) > perIp) {
      logger.warn({ cap: 'code-ip' }, 'code e-mail skipped: per-IP daily cap reached');
      return false;
    }
    const total = config.AUTH_CODES_PER_DAY_TOTAL * scale;
    if (total > 0 && (await bump(key('cap', 'code-total', day))) > total) {
      logger.warn({ cap: 'code-total' }, 'code e-mail skipped: site-wide daily cap reached');
      return false;
    }
    return true;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return true;
  }
}
