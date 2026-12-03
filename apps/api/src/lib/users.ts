import { and, count, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { CreditSource } from '../ai/spend.js';
import { db, schema } from '../db/client.js';
import type { User } from '../db/schema.js';
import { PLANS, type PlanKey } from './pricing.js';
import { slugify } from './slug.js';
import { monthKey } from '../game/dates.js';

const ADJ = ['brave', 'sunny', 'swift', 'quiet', 'lucky', 'bold', 'merry', 'misty', 'cosmic', 'golden', 'wild', 'gentle'];
const NOUN = ['otter', 'falcon', 'maple', 'comet', 'harbor', 'meadow', 'lynx', 'river', 'summit', 'willow', 'atlas', 'ember'];

async function freeUsername(base: string): Promise<string> {
  let root = slugify(base, 20).replace(/-/g, '_') || 'explorer';
  if (root.length < 3) root = `${root}_${ADJ[Math.floor(Math.random() * ADJ.length)]}`;
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? root : `${root}${Math.floor(Math.random() * 9000 + 100)}`;
    const [hit] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, candidate));
    if (!hit) return candidate;
  }
  return `${root}_${Date.now().toString(36)}`;
}

export function randomDisplayName(): string {
  const a = ADJ[Math.floor(Math.random() * ADJ.length)]!;
  const n = NOUN[Math.floor(Math.random() * NOUN.length)]!;
  return `${a[0]!.toUpperCase()}${a.slice(1)} ${n[0]!.toUpperCase()}${n.slice(1)}`;
}

/** Where a new account came from (all optional; the browser sends what it remembered for this visit). */
export interface SignupSource {
  signupFrom?: string | null;
  landingPath?: string | null;
  landingSource?: string | null;
}

/** A site path only: starts with one "/", no query or fragment, safe characters, at most 200 characters. */
export function cleanPath(v: string | null | undefined): string | null {
  if (typeof v !== 'string') return null;
  const path = v.split(/[?#]/)[0]!.trim();
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  if (!/^[A-Za-z0-9/_.~%-]+$/.test(path)) return null;
  return path.slice(0, 200);
}

/** A short source tag: lower-case letters, digits, dot, dash, underscore and colon, at most 60 characters. */
export function cleanSourceTag(v: string | null | undefined): string | null {
  if (typeof v !== 'string') return null;
  const tag = v.trim().toLowerCase().slice(0, 60);
  return /^[a-z0-9._:-]+$/.test(tag) ? tag : null;
}

export async function findOrCreateUser(
  email: string,
  opts: { displayName?: string; homeCountry?: string | null; role?: string; source?: SignupSource } = {},
): Promise<{ user: User; isNew: boolean }> {
  const normal = email.trim().toLowerCase();
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, normal));
  if (existing) return { user: existing, isNew: false };
  const displayName = opts.displayName?.trim() || randomDisplayName();
  const username = await freeUsername(normal.split('@')[0] ?? displayName);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: normal,
      username,
      displayName,
      homeCountry: opts.homeCountry?.toUpperCase().slice(0, 2) ?? null,
      role: opts.role ?? 'user',
      aiPeriod: monthKey(),
      signupFrom: cleanPath(opts.source?.signupFrom),
      landingPath: cleanPath(opts.source?.landingPath),
      landingSource: cleanSourceTag(opts.source?.landingSource),
    })
    .onConflictDoNothing()
    .returning();
  if (!user) {
    const [again] = await db.select().from(schema.users).where(eq(schema.users.email, normal));
    return { user: again!, isNew: false };
  }
  return { user, isNew: true };
}

export async function userCount(): Promise<number> {
  const [r] = await db.select({ n: count() }).from(schema.users);
  return r?.n ?? 0;
}

/** The best plan a user can act with: their own (free/plus) or an organisation's. */
export async function effectivePlan(user: User, orgId?: string | null): Promise<PlanKey> {
  if (orgId) {
    const [o] = await db.select({ plan: schema.organizations.plan }).from(schema.organizations).where(eq(schema.organizations.id, orgId));
    return (o?.plan as PlanKey) ?? 'free';
  }
  return (user.plan as PlanKey) ?? 'free';
}

export async function aiCreditsStatus(user: User) {
  const orgPlans = await db
    .select({ plan: schema.organizations.plan })
    .from(schema.orgMembers)
    .innerJoin(schema.organizations, eq(schema.orgMembers.orgId, schema.organizations.id))
    .where(eq(schema.orgMembers.userId, user.id));
  const limits = [PLANS[(user.plan as PlanKey) ?? 'free'].aiCredits, ...orgPlans.map((o) => PLANS[(o.plan as PlanKey) ?? 'free'].aiCredits)];
  const monthly = Math.max(...limits);
  const period = monthKey();
  const used = user.aiPeriod === period ? user.aiCreditsUsed : 0;
  const unlimited = user.role === 'admin';
  const paid = user.aiCreditsPaid ?? 0;
  return { monthly, used, bonus: user.aiCreditsBonus, paid, remaining: unlimited ? 9999 : Math.max(0, monthly - used) + user.aiCreditsBonus + paid, period, unlimited };
}

/**
 * The plan behind an ACTIVE Stripe subscription (the person's, or one of their organisations'), with the most monthly
 * designs. Plans set by an admin or granted for a while are not paid for, so they don't count (owner rule, 3 Dec 2026).
 */
export async function paidPlanFor(user: User): Promise<PlanKey | null> {
  const rows = await db
    .select({ plan: schema.subscriptions.plan })
    .from(schema.subscriptions)
    .where(
      and(
        eq(schema.subscriptions.status, 'active'),
        or(
          and(eq(schema.subscriptions.userId, user.id), isNull(schema.subscriptions.orgId)),
          inArray(schema.subscriptions.orgId, db.select({ id: schema.orgMembers.orgId }).from(schema.orgMembers).where(eq(schema.orgMembers.userId, user.id))),
        ),
      ),
    );
  let best: PlanKey | null = null;
  for (const r of rows) {
    const p = r.plan as PlanKey;
    if (p in PLANS && (!best || PLANS[p].aiCredits > PLANS[best].aiCredits)) best = p;
  }
  return best;
}

export type AiCreditUse = { ok: false } | { ok: true; source: CreditSource; plan: PlanKey | null };

/**
 * Uses one AI design credit and says where it came from, so only paid ones may use the paid AI API (ai/spend.ts).
 * Order: a paid plan's monthly designs, then Design Pack credits (paid), then free monthly designs, then free gifts.
 * The free monthly allowance stays a hard per-account cap per calendar month (users.ai_credits_used / ai_period).
 */
export async function consumeAiCredit(user: User): Promise<AiCreditUse> {
  const s = await aiCreditsStatus(user);
  if (s.unlimited) return { ok: true, source: 'admin', plan: null };
  if (s.remaining <= 0) return { ok: false };
  const useMonthly = async () =>
    db
      .update(schema.users)
      .set({ aiCreditsUsed: user.aiPeriod === s.period ? sql`${schema.users.aiCreditsUsed} + 1` : 1, aiPeriod: s.period })
      .where(eq(schema.users.id, user.id));
  const paidPlan = await paidPlanFor(user);
  if (paidPlan && s.used < PLANS[paidPlan].aiCredits) {
    await useMonthly();
    return { ok: true, source: 'plan-paid', plan: paidPlan };
  }
  if (s.paid > 0) {
    await db.update(schema.users).set({ aiCreditsPaid: sql`greatest(0, ${schema.users.aiCreditsPaid} - 1)` }).where(eq(schema.users.id, user.id));
    return { ok: true, source: 'pack', plan: null };
  }
  if (s.used < s.monthly) {
    await useMonthly();
    return { ok: true, source: 'plan-free', plan: null };
  }
  await db.update(schema.users).set({ aiCreditsBonus: sql`greatest(0, ${schema.users.aiCreditsBonus} - 1)` }).where(eq(schema.users.id, user.id));
  return { ok: true, source: 'gift', plan: null };
}
