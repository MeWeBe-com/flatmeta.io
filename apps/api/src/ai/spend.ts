/**
 * Owner cost-control rule (3 Dec 2026): paid AI APIs run ONLY for an AI Design that a paying customer paid for, and
 * only when what they paid for that design covers its estimated API cost. Nothing else may spend: not free designs,
 * not anonymous features (search, suggestions, Ask), not moderation, not admin tools, not background jobs.
 *
 * How it is enforced: the text and image helpers (ai/text, ai/image) make a paid call only when handed an AiGrant,
 * and the only code that creates one is grantForDesign(), called by the designer route after it took a PAID credit.
 * Every other caller gets null / procedural art and uses its free fallback, so a new caller cannot spend by accident.
 *
 * Limits on top: AI_PAID_ENABLED=false (kill switch), a per-account and a site-wide daily cap in estimated cents.
 */
import { config, textProvider } from '../config.js';
import { logger } from '../lib/logger.js';
import { PLANS, SUBSCRIPTION_PRICES, UPGRADES, type PlanKey } from '../lib/pricing.js';
import { key, redis } from '../lib/redis.js';
import { dayKey } from '../game/dates.js';

/** Where the credit for a design came from (lib/users.ts consumeAiCredit). Only 'pack' and 'plan-paid' were paid for. */
export type CreditSource = 'plan-paid' | 'plan-free' | 'gift' | 'pack' | 'admin';

/** Permission to spend on one design run. Created only by grantForDesign(). */
export interface AiGrant {
  readonly userId: string;
  readonly purpose: 'design';
  /** Paid cover images too (only when the payment covers the copy and three images). */
  readonly images: boolean;
  readonly costCents: number;
}

/** What a payment brings in after Stripe's fee (2.9% + 30¢), in cents. */
const net = (cents: number) => Math.max(0, cents * 0.971 - 30);

/** What the customer paid for one design, after fees: a Design Pack's price per design, or the plan's monthly price per monthly design. */
export function revenuePerDesignCents(source: CreditSource, plan?: PlanKey | null): number {
  if (source === 'pack') return net(UPGRADES.credits.priceCents) / UPGRADES.credits.credits;
  if (source === 'plan-paid' && plan && plan in SUBSCRIPTION_PRICES) {
    const p = plan as keyof typeof SUBSCRIPTION_PRICES;
    return net(SUBSCRIPTION_PRICES[p].month) / Math.max(1, PLANS[p].aiCredits);
  }
  return 0;
}

const paidImageProvider = () => (config.AI_IMAGE_PROVIDER === 'openai' && !!config.OPENAI_API_KEY) || (config.AI_IMAGE_PROVIDER === 'gemini' && !!config.GEMINI_API_KEY);

/** A paid text model is configured and the kill switch is off. */
export const paidAiConfigured = () => config.AI_PAID_ENABLED && textProvider() !== 'heuristic';

/**
 * Whether the site may SELL AI designs (the Design Pack, the "AI designs" plan bullets): only when a paid model can
 * actually write them and a pack's price covers the copy. Otherwise buyers would pay for templates (QA Wave C).
 */
export const aiDesignsForSale = () => paidAiConfigured() && revenuePerDesignCents('pack') >= config.AI_DESIGN_TEXT_COST_CENTS;

/**
 * The one door to paid AI: a grant for one design run, or null (then the designer uses its free templates).
 * Null when the credit was not paid for, the payment doesn't cover the estimated cost, the kill switch is on, or the
 * account's or the site's daily cap would be passed. The cost is reserved up front, so parallel runs can't overshoot.
 */
export async function grantForDesign(userId: string, source: CreditSource, plan?: PlanKey | null): Promise<AiGrant | null> {
  if (!paidAiConfigured()) return null;
  const revenue = revenuePerDesignCents(source, plan);
  const text = config.AI_DESIGN_TEXT_COST_CENTS;
  if (revenue < text || revenue <= 0) return null;
  const images = paidImageProvider() && revenue >= text + 3 * config.AI_IMAGE_COST_CENTS;
  const cost = text + (images ? 3 * config.AI_IMAGE_COST_CENTS : 0);
  const day = dayKey();
  const kAccount = key('ai-spend', userId, day);
  const kTotal = key('ai-spend-total', day);
  try {
    const [acc, tot] = await Promise.all([redis.incrby(kAccount, cost), redis.incrby(kTotal, cost)]);
    await Promise.all([redis.expire(kAccount, 26 * 3600), redis.expire(kTotal, 26 * 3600)]);
    if (acc > config.AI_DAILY_CAP_CENTS_PER_ACCOUNT || tot > config.AI_DAILY_CAP_CENTS_TOTAL) {
      await Promise.all([redis.decrby(kAccount, cost), redis.decrby(kTotal, cost)]);
      logger.warn({ userId, cap: acc > config.AI_DAILY_CAP_CENTS_PER_ACCOUNT ? 'account' : 'total' }, 'paid AI: daily cap reached, using templates');
      return null;
    }
  } catch {
    return null; // fail closed: no Redis, no paid AI
  }
  return { userId, purpose: 'design', images, costCents: cost };
}

/** Today's estimated paid-AI spend (cents) for one account and the whole site (admin view, tests). */
export async function spentToday(userId?: string): Promise<{ account: number | null; total: number }> {
  const day = dayKey();
  const [acc, tot] = await Promise.all([userId ? redis.get(key('ai-spend', userId, day)) : Promise.resolve(null), redis.get(key('ai-spend-total', day))]);
  return { account: userId ? Number(acc ?? 0) : null, total: Number(tot ?? 0) };
}
