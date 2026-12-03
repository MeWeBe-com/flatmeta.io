import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { config } from '../src/config.js';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis, key, redis } from '../src/lib/redis.js';
import { dayKey } from '../src/game/dates.js';
import { aiDesignsForSale, grantForDesign, revenuePerDesignCents, spentToday } from '../src/ai/spend.js';
import { generateJson } from '../src/ai/text/index.js';
import { consumeAiCredit } from '../src/lib/users.js';
import type { App } from '../src/app.js';
import { freeRect, getApp, login } from './helpers.js';
import { z } from 'zod';

/**
 * Owner cost-control rule (3 Dec 2026) and QA Wave C: paid AI only for a design the customer paid for, when that
 * payment covers the cost; never for free, anonymous, admin or background work; daily caps and a kill switch; the
 * AI Design Pack is not sold while AI can't deliver it.
 */
let app: App;
const saved = { key: config.ANTHROPIC_API_KEY, provider: config.AI_TEXT_PROVIDER, on: config.AI_PAID_ENABLED, acc: config.AI_DAILY_CAP_CENTS_PER_ACCOUNT, tot: config.AI_DAILY_CAP_CENTS_TOTAL };
// The test setup forces AI_TEXT_PROVIDER=heuristic; these tests switch a paid provider on (never actually called).
const withKey = () => Object.assign(config, { ANTHROPIC_API_KEY: 'sk-ant-test-dummy-never-called', AI_TEXT_PROVIDER: 'anthropic' });
beforeAll(async () => {
  app = await getApp();
});
afterEach(() => {
  Object.assign(config, { ANTHROPIC_API_KEY: saved.key, AI_TEXT_PROVIDER: saved.provider, AI_PAID_ENABLED: saved.on, AI_DAILY_CAP_CENTS_PER_ACCOUNT: saved.acc, AI_DAILY_CAP_CENTS_TOTAL: saved.tot });
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await closeRedis();
});
const json = (r: { body: string }) => JSON.parse(r.body);

describe('what a design brings in, after Stripe fees', () => {
  it('Design Pack ≈ 18¢, Plus ≈ 15¢, Business ≈ 28¢, Brand ≈ 48¢ per design; free credits 0', () => {
    expect(revenuePerDesignCents('pack')).toBeCloseTo(18.2, 0);
    expect(revenuePerDesignCents('plan-paid', 'plus')).toBeCloseTo(15.2, 0);
    expect(revenuePerDesignCents('plan-paid', 'business')).toBeCloseTo(27.9, 0);
    expect(revenuePerDesignCents('plan-paid', 'brand')).toBeCloseTo(48.3, 0);
    for (const s of ['plan-free', 'gift', 'admin'] as const) expect(revenuePerDesignCents(s)).toBe(0);
  });
});

describe('selling AI designs (QA Wave C)', () => {
  it('no AI key: no Design Pack for sale (409, nothing charged), no "AI designs" bullets, features.aiDesigns false', async () => {
    Object.assign(config, { ANTHROPIC_API_KEY: undefined });
    const u = await login();
    const res = await app.inject({ method: 'POST', url: '/v1/billing/credits', headers: u.headers });
    expect(res.statusCode).toBe(409);
    expect(json(res).error.code).toBe('ai_unavailable');
    const plans = json(await app.inject({ url: '/v1/billing/plans' }));
    expect(plans.aiDesigns).toBe(false);
    expect(plans.upgrades.map((x: { key: string }) => x.key)).not.toContain('credits');
    expect(JSON.stringify(plans.plans)).not.toMatch(/AI designs/);
    expect(JSON.stringify(plans.plans)).toMatch(/30 template designs \/ month/);
    expect(json(await app.inject({ url: '/v1/features' })).aiDesigns).toBe(false);
  });

  it('with a key it is on sale again; the kill switch takes it off', async () => {
    withKey();
    expect(aiDesignsForSale()).toBe(true);
    const plans = json(await app.inject({ url: '/v1/billing/plans' }));
    expect(plans.upgrades.map((x: { key: string }) => x.key)).toContain('credits');
    expect(JSON.stringify(plans.plans)).toMatch(/30 AI designs \/ month/);
    expect(JSON.stringify(plans.plans)).toMatch(/3 template designs \/ month/); // free designs are always templates
    config.AI_PAID_ENABLED = false;
    expect(aiDesignsForSale()).toBe(false);
  });
});

describe('the one door to paid AI', () => {
  it('generateJson never calls a model without a grant, even with a key set', async () => {
    withKey();
    const fetchSpy = vi.fn((_url: unknown, _init?: unknown) => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await generateJson({ schema: z.object({ a: z.string() }), system: 's', prompt: 'p' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('grants only paid credits that cover the cost, within the daily caps; the kill switch closes it', async () => {
    withKey();
    const u = await login();
    for (const s of ['plan-free', 'gift', 'admin'] as const) expect(await grantForDesign(u.user.id, s)).toBeNull();
    const g = await grantForDesign(u.user.id, 'pack');
    expect(g).toMatchObject({ purpose: 'design', images: false, costCents: 10 }); // procedural images: a pack doesn't cover paid ones
    config.AI_DAILY_CAP_CENTS_PER_ACCOUNT = 15; // 10 already reserved today
    expect(await grantForDesign(u.user.id, 'pack')).toBeNull();
    expect((await spentToday(u.user.id)).account).toBe(10); // the refused one is not counted
    config.AI_DAILY_CAP_CENTS_PER_ACCOUNT = saved.acc;
    config.AI_PAID_ENABLED = false;
    expect(await grantForDesign(u.user.id, 'pack')).toBeNull();
    config.AI_PAID_ENABLED = true;
    // Site-wide cap.
    await redis.set(key('ai-spend-total', dayKey()), String(config.AI_DAILY_CAP_CENTS_TOTAL));
    expect(await grantForDesign((await login()).user.id, 'pack')).toBeNull();
    await redis.del(key('ai-spend-total', dayKey()));
  });
});

describe('design credits: paid first, free monthly a hard cap', () => {
  it('a free account: pack credits (paid) first, then 3 free a month, then gifts, then none', async () => {
    const u = await login();
    await db.update(schema.users).set({ aiCreditsPaid: 1, aiCreditsBonus: 1 }).where(eq(schema.users.id, u.user.id));
    const fresh = async () => (await db.select().from(schema.users).where(eq(schema.users.id, u.user.id)))[0]!;
    const sources: string[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await consumeAiCredit(await fresh());
      sources.push(r.ok ? r.source : 'none');
    }
    expect(sources).toEqual(['pack', 'plan-free', 'plan-free', 'plan-free', 'gift', 'none']);
  });

  it('a plan set without a subscription (admin, grant) is not paid; an active subscription is', async () => {
    const u = await login();
    await db.update(schema.users).set({ plan: 'plus' }).where(eq(schema.users.id, u.user.id));
    const me = async () => (await db.select().from(schema.users).where(eq(schema.users.id, u.user.id)))[0]!;
    expect(await consumeAiCredit(await me())).toMatchObject({ ok: true, source: 'plan-free' });
    await db.insert(schema.subscriptions).values({ userId: u.user.id, plan: 'plus', interval: 'month', status: 'active', stripeSubscriptionId: `sub_ai_${Date.now()}` });
    expect(await consumeAiCredit(await me())).toMatchObject({ ok: true, source: 'plan-paid', plan: 'plus' });
  });

  it('a free design runs on templates and spends nothing, even with a key configured', async () => {
    withKey();
    const fetchSpy = vi.fn((_url: unknown, _init?: unknown) => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', fetchSpy);
    const u = await login();
    const plot = json(await app.inject({ method: 'POST', url: '/v1/plots/claim', headers: u.headers, payload: { rect: freeRect() } })).plot;
    const before = (await spentToday()).total;
    const { jobId } = json(await app.inject({ method: 'POST', url: '/v1/ai/design', headers: u.headers, payload: { plotId: plot.id, brief: 'A tiny coffee spot' } }));
    let job: { status: string; output: { provider: string } } | null = null;
    for (let i = 0; i < 50 && job?.status !== 'done'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      job = json(await app.inject({ url: `/v1/ai/jobs/${jobId}`, headers: u.headers })).job;
    }
    expect(job?.status).toBe('done');
    expect(job?.output.provider).toBe('heuristic');
    expect((await spentToday()).total).toBe(before);
    expect(fetchSpy.mock.calls.some((c) => /anthropic|openai|googleapis/.test(String(c[0])))).toBe(false);
  });
});
