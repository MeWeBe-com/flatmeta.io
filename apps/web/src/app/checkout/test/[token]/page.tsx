import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { serverApi } from '@/lib/server-api';
import { PageShell } from '@/components/site-chrome';
import { TestCheckoutButton } from './test-checkout-button';

/**
 * The hidden live test purchase (apps/api/src/services/test-checkout.ts): 1 USD through live Stripe Checkout, buys
 * nothing, refunded from the Stripe dashboard. Linked from nowhere; the API answers 404 for a wrong token, off
 * production or without a live key, and so does this page. noindex here, x-robots-tag from proxy.ts, and robots.txt
 * disallows /checkout.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Live payment test',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer', // the token is in this page's URL: never send it to Stripe or anyone else
};

export default async function TestCheckoutPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ result?: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const ok = await serverApi<{ ok: boolean; amountCents: number; currency: string }>(`/billing/test-checkout/${token}`, { auth: false }).catch(() => null);
  if (!ok?.ok) notFound();
  const { result } = await searchParams;
  return (
    <PageShell>
      <section id="main" className="max-w-lg mx-auto px-4 py-16 space-y-5" data-testid="test-checkout">
        <h1 className="text-3xl font-bold">Live payment test</h1>
        {result === 'paid' && (
          <p className="surface p-4" role="status">
            Payment received. It buys nothing on FlatMeta. Refund it in the Stripe dashboard: Payments → this 1.00 USD payment → Refund.
          </p>
        )}
        {result === 'cancelled' && <p className="surface p-4" role="status">Cancelled: nothing was charged.</p>}
        <p className="muted">
          This page charges a real card <strong>1.00 USD</strong> through live Stripe Checkout, to prove payments work end to end. It buys
          nothing: no plan, land or credits. Refund it afterwards from the Stripe dashboard.
        </p>
        <TestCheckoutButton token={token} />
      </section>
    </PageShell>
  );
}
