import type { Metadata } from 'next';
import { FREE_LAND_CELLS, PAID_CHECKOUT } from '@/lib/config';
import { PageShell } from '@/components/site-chrome';
import { Breadcrumbs, JsonLd, softwareAppJsonLd, withSocial } from '@/lib/seo';
import { serverApi } from '@/lib/server-api';
import { PricingClient, type Plans } from './pricing-client';
import { PricingLoader } from './pricing-loader';
import { Faq, HowItWorks, PaymentTrust, TrustStats } from '@/components/trust';
import { CustomerStories, FoundingOffer } from '@/components/social-proof';

// QA2: rendered per request (the API data is still cached for 5 minutes). A page built during a deploy would
// otherwise keep the previous API's plans and prices in the build until the cache gave way.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = withSocial({
  title: 'Pricing',
  description: PAID_CHECKOUT ? 'Free Homestead plot for everyone. Buy land by the cell, boost your plot, or get Plus, Business or Brand.' : `Claim up to ${FREE_LAND_CELLS} squares of the world map for free. Everything free works today; paid plans open later.`,
  alternates: { canonical: '/pricing' },
});

export default async function PricingPage() {
  const data = await serverApi<Plans>('/billing/plans', { auth: false, revalidate: 300 }).catch(() => null);
  return (
    <PageShell wide>
      <Breadcrumbs trail={[{ name: 'Pricing', path: '/pricing' }]} />
      <JsonLd data={softwareAppJsonLd(data?.plans)} />
      <div id="main" className="space-y-12">
        <div className="text-center max-w-2xl mx-auto">
          <h1 className="text-4xl md:text-6xl font-bold">Simple, <span className="text-gradient">fair</span> pricing</h1>
          <p className="muted mt-4 text-lg">Play for free forever. Pay for more land, more reach and business tools. Never for XP.</p>
        </div>
        {data ? <PricingClient data={data} /> : <PricingLoader />}
        {/* GL3c: what buyers check before paying. */}
        <PaymentTrust />
        <FoundingOffer founding={data?.founding} launchOffer={data?.launchOffer} />
        <CustomerStories />
        <TrustStats />
        <HowItWorks audience="everyone" />
        <Faq claimFree={(data?.landmarkPriceCents ?? 0) === 0} />
      </div>
    </PageShell>
  );
}
