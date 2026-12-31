'use client';

import Link from 'next/link';
import { ComingSoon } from '@/components/coming-soon';
import { FREE_LAND_CELLS, PAID_CHECKOUT } from '@/lib/config';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { ApiError, post } from '@/lib/api';
import { usd } from '@/lib/format';
import { subscriptionTerms } from '@flatmeta/shared';
import { LAND_EXAMPLES, LAND_PRICE_LINE, landTotalCents } from '@/lib/land-price';
import { useAfterSignIn, useGame, useSession } from '@/components/providers';
import { Spinner, clsx } from '@/components/ui';

export interface Plans {
  mock: boolean;
  plans: { key: string; name: string; month: number; year: number; features: string[]; for: string; org?: boolean }[];
  tiers: { tier: string; label: string; priceCents: number; description: string }[];
  upgrades: { key: string; label: string; priceCents: number }[];
  landmarkPriceCents: number;
  /** GL3b: an optional launch offer (LAUNCH_OFFER on the API). */
  launchOffer?: string | null;
  /** R3d: founding places (real counts from the API). */
  founding?: { total: number; taken: number; left: number } | null;
}

export function PricingClient({ data }: { data: Plans }) {
  const [yearly, setYearly] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const { me, loading, openSignIn } = useSession();
  const { toast } = useGame();
  const router = useRouter();
  // 3 Dec 2026 QA: a click before the session had loaded told a signed-in person to sign in, and after signing in
  // nothing happened. Now the click waits for the session, and a new sign-in carries on to checkout.
  const [pending, setPending] = useState<{ plan: string; org?: boolean; until: 'loaded' | 'signed-in' } | null>(null);
  const [afterSignIn, signedInGo] = useAfterSignIn();
  const nameOf = (plan: string) => data.plans.find((p) => p.key === plan)?.name ?? plan;

  const go = async (plan: string, orgId?: string) => {
    setBusy(plan);
    try {
      const r = await post<{ url: string }>('/billing/checkout', { plan, interval: yearly ? 'year' : 'month', orgId });
      window.location.assign(r.url);
    } catch (e) {
      toast({ kind: 'error', title: e instanceof ApiError ? e.message : 'Checkout unavailable' });
    } finally {
      setBusy(null);
    }
  };

  const subscribe = async (plan: string, org?: boolean) => {
    if (loading) {
      setBusy(plan);
      return setPending({ plan, org, until: 'loaded' });
    }
    if (!me.user) {
      setPending({ plan, org, until: 'signed-in' });
      return openSignIn(`Sign in to start ${nameOf(plan)}.`, afterSignIn);
    }
    if (org) {
      const target = me.orgs?.find((o) => o.role === 'owner' || o.role === 'admin');
      // Keep the billing period the visitor chose (Yearly is the default) through organisation set-up.
      if (!target) return router.push(`/dashboard/orgs?create=1&plan=${plan}&interval=${yearly ? 'year' : 'month'}`);
      return go(plan, target.id);
    }
    return go(plan);
  };
  // The session finished loading, or the person just signed in: carry on with the plan they chose.
  useEffect(() => {
    if (!pending || loading) return;
    // Waiting for a sign-in from this click's sign-in box only: a later sign-in elsewhere never starts a checkout.
    if (pending.until === 'signed-in' && !signedInGo) return;
    const p = pending;
    setBusy(null);
    setPending(null);
    void subscribe(p.plan, p.org);
    // subscribe reads the latest session; it is not a dependency on purpose (it changes every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, signedInGo, me.user, pending]);


  return (
    <div className="space-y-16">
      <div className="flex justify-center">
        <div className="surface rounded-full p-1 flex text-sm">
          <button className={clsx('tap justify-center px-5 h-9 rounded-full', !yearly && 'bg-white/10 font-semibold')} aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
          <button className={clsx('tap justify-center px-5 h-9 rounded-full', yearly && 'bg-white/10 font-semibold')} aria-pressed={yearly} onClick={() => setYearly(true)}>Yearly <span className="text-[var(--color-teal)] ml-1">· 2 months free</span></button>
        </div>
      </div>
      {data.launchOffer && (
        <p className="text-center rounded-2xl px-4 py-3 bg-[rgb(255_201_77/.1)] text-[var(--color-gold)] font-semibold" data-testid="launch-offer">{data.launchOffer}</p>
      )}
      {/* GL3z: the plan cards' <h3> names sit under an <h2> (Lighthouse heading-order). */}
      <h2 className="sr-only">Plans</h2>
      {/* minmax(0, 1fr): a long button label wraps inside its card instead of widening the page (M11). */}
      <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-2 xl:grid-cols-4 gap-4">
        {data.plans.map((p) => {
          const price = yearly ? p.year / 12 : p.month;
          const highlight = p.key === 'business';
          return (
            <div key={p.key} id={p.key} className={clsx('surface p-6 flex flex-col relative scroll-mt-24', highlight && 'border-[var(--color-teal)] shadow-[var(--shadow-teal)]')}>
              {/* 30 Dec 2026 (UK subscription contract rules from 1 Jan 2027): no "Most popular" label on any plan. */}
              <div className="text-sm muted">{p.for}</div>
              <h3 className="text-2xl font-bold mt-1">{p.name}</h3>
              <div className="mt-4 flex items-end gap-1">
                {/* M11: the Free plan's heading already says "Free": its price reads "$0 forever", not "Free" again. */}
                <span className="font-display text-4xl font-bold" data-testid="plan-price">{usd(p.month === 0 ? 0 : Math.round(price))}</span>
                <span className="muted mb-1">{p.month === 0 ? 'forever' : '/mo'}</span>
              </div>
              {p.month > 0 && yearly && <div className="text-xs muted">billed {usd(p.year)} yearly · <span className="text-[var(--color-teal)]">you save {usd(p.month * 12 - p.year)}</span></div>}
              <ul className="mt-6 space-y-2 text-sm flex-1">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2"><Check size={16} className="text-[var(--color-teal)] shrink-0 mt-0.5" /> {f}</li>
                ))}
              </ul>
              {p.key === 'free' ? (
                <Link href="/?claim" className="btn-ghost mt-6">Claim your first plot</Link>
              ) : !PAID_CHECKOUT ? (
                <ComingSoon compact className="mt-6" text={`${p.name} isn’t open yet. Everything free works today.`} />
              ) : (
                <>
                {/* UK subscription rules (31 Dec 2026): the key terms before payment, in the same words as checkout. */}
                <p className="mt-6 text-xs muted" data-testid="plan-terms">{subscriptionTerms(yearly ? 'year' : 'month', yearly ? p.year : p.month)}</p>
                <button className={clsx('mt-4 whitespace-normal text-center h-auto min-h-11 py-2', highlight ? 'btn-primary' : 'btn-ghost')} disabled={busy === p.key} onClick={() => void subscribe(p.key, p.org)}>
                  {busy === p.key && <Spinner />} {p.org ? `Get ${p.name} for my organisation` : `Get ${p.name}`}
                </button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {data.mock && PAID_CHECKOUT && <p className="text-center text-xs text-[var(--color-gold)]">Payments are in test mode on this server. No real charges are made.</p>}
      {!PAID_CHECKOUT && (
        <div className="flex justify-center">
          <ComingSoon text={`Paid plans, extra land and boosts aren’t open yet. Right now everyone can claim up to ${FREE_LAND_CELLS} squares of land for free, and editing, chat and clans are all open.`} />
        </div>
      )}

      <section className="grid lg:grid-cols-2 gap-8 items-start">
        <div>
          <h2 className="text-3xl font-bold">Land: $1 a square</h2>
          <p className="muted mt-2" data-testid="land-price-line">
            {PAID_CHECKOUT ? `${LAND_PRICE_LINE} The same price everywhere on the map, from a city centre to the open ocean. Buy once and keep it: no rent.` : `Planned price once payments open: $1 a square. For now your first ${FREE_LAND_CELLS} squares are free, anywhere on the map.`}
          </p>
          <div className="mt-6 space-y-2" aria-label="What a first plot costs">
            {LAND_EXAMPLES.map((ex) => {
              const cents = landTotalCents(ex.cells, true);
              return (
                <div key={ex.cells} className="surface p-4 flex items-center gap-4">
                  <span className="size-10 rounded-xl grid place-items-center font-display font-bold bg-[rgb(45_226_196/.13)] text-[var(--color-teal)]">{ex.cells}</span>
                  <div className="flex-1">
                    <div className="font-semibold">{ex.label}</div>
                    <div className="text-xs muted">{ex.cells === 1 ? 'Your first square: free' : `${ex.cells} × $1, first square free`}</div>
                  </div>
                  <div className="font-display font-bold">{cents === 0 ? 'Free' : usd(cents)}</div>
                </div>
              );
            })}
            <p className="text-xs muted pt-1">After your first plot, every square is $1. Organisations pay $1 for every square.</p>
          </div>
        </div>
        <div>
          <h2 className="text-3xl font-bold">Boosts</h2>
          <p className="muted mt-2">Stand out when it matters. Cosmetic and reach only: XP and ranks can never be bought.</p>
          <div className="mt-6 space-y-2">
            {data.upgrades.map((u) => (
              <div key={u.key} className="surface p-4 flex items-center justify-between">
                <span className="font-semibold">{u.label}</span>
                <span className="font-display font-bold">{usd(u.priceCents)}</span>
              </div>
            ))}
            <div className="surface p-4 flex items-center justify-between border-[rgb(255_201_77/.4)]">
              {data.landmarkPriceCents === 0 ? (
                <>
                  <span><span className="font-semibold">Claim your company’s page</span><span className="block text-xs muted">Land is reserved for many companies next to their headquarters. Verified staff claim it free.</span></span>
                  <Link href="/brands" className="tap justify-end font-display font-bold text-[var(--color-gold)] underline">Free</Link>
                </>
              ) : (
                <>
                  <span><span className="font-semibold">Landmark claim</span><span className="block text-xs muted">For verified organisations claiming their showcase plot. Includes 3 months of Brand.</span></span>
                  <span className="font-display font-bold text-[var(--color-gold)]">{usd(data.landmarkPriceCents)}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
