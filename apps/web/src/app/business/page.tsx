import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck, Bot, Clock, LineChart, MapPinned, Megaphone, Sparkles, Users } from 'lucide-react';
import { PageShell } from '@/components/site-chrome';
import { Breadcrumbs, siteTitle, withSocial } from '@/lib/seo';
import { PlotGrid } from '@/components/ui';
import { Faq, HowItWorks, PaymentTrust, TrustStats } from '@/components/trust';
import { CustomerStories, FoundingOffer } from '@/components/social-proof';
import { usd } from '@/lib/format';
import { serverApi } from '@/lib/server-api';
import type { Plot } from '@/lib/types';
import { brandsStrip } from '@/lib/brands-strip';

// QA2: rendered per request (the API data is still cached for 5 minutes). A page built during a deploy would
// otherwise keep the previous API's plans and prices in the build until the cache gave way.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = withSocial({
  alternates: { canonical: '/business' },
  title: siteTitle('FlatMeta for Business: verified map pages for shops & brands'),
  // Site fixes 16 and 20 Dec 2026 (fix 1a): no "AI agents find" promise while nothing is indexed yet.
  description: 'A verified page for your business on a world map people explore, with hours, offers and booking links that search engines and AI tools can read.',
});

const FEATURES = [
  { icon: MapPinned, title: 'Your spot on the living map', body: 'A glowing plot on the exact block where your customers are, visible from the globe down to the street.' },
  { icon: Sparkles, title: 'Designed in a minute', body: 'Describe your place; the Plot Designer drafts the copy and original artwork. Three options, one click.' },
  { icon: Bot, title: 'Readable by AI agents', body: 'Every plot is clean, structured data (schema.org LocalBusiness) and available over our MCP server for AI tools that use it.' },
  { icon: Clock, title: 'Hours, offers and "Open now"', body: 'Opening hours, a live open/closed badge, booking links and a featured offer that changes when you want.' },
  { icon: BadgeCheck, title: 'Verified badge, free', body: 'Prove you work there with an email at your domain or one DNS record, and a verified badge shows on your plot, your organisation page and everywhere you appear. Free on every plan; paying never verifies.' },
  { icon: Megaphone, title: 'Spotlight and Beacons', body: 'Glow brighter on the map and appear first in your city and country when it matters most.' },
  { icon: LineChart, title: 'Visits and likes', body: 'See how many explorers visit, like and sign your guestbook. Campaign analytics are coming next.' },
  { icon: Users, title: 'Team seats', body: 'Invite your team to edit plots for your organisation, with roles for owners, admins and editors.' },
];

export default async function BusinessPage() {
  const [showcase, plans] = await Promise.all([
    serverApi<{ plots: Plot[] }>('/plots?kind=showcase&sort=loved&limit=48', { auth: false, revalidate: 300 }).catch(() => null),
    serverApi<{ landmarkPriceCents: number; plans: { key: string; month: number; year: number }[]; launchOffer?: string | null; founding?: { total: number; taken: number; left: number } | null }>('/billing/plans', { auth: false, revalidate: 300 }).catch(() => null),
  ]);
  const claimFree = (plans?.landmarkPriceCents ?? 0) === 0;
  const strip = brandsStrip(showcase?.plots ?? []);
  const business = plans?.plans.find((p) => p.key === 'business');
  return (
    <PageShell wide>
      <Breadcrumbs trail={[{ name: 'For business', path: '/business' }]} />
      <div id="main" className="space-y-20">
        <section className="text-center max-w-3xl mx-auto pt-6">
          <span className="chip chip-teal">For local businesses &amp; brands</span>
          <h1 className="text-4xl md:text-6xl font-bold mt-4">Be the place people <span className="text-gradient">and AI</span> find on the map</h1>
          <p className="muted text-lg mt-4">People now ask AI assistants as well as Google where to eat, shop and book. FlatMeta gives your business a beautiful, verified home on a playful world map, published as schema.org data that search engines can read and available to AI tools through our API and MCP server.</p>
          <div className="flex flex-wrap justify-center gap-3 mt-8">
            <Link href="/pricing" className="btn-primary btn-lg">See Business plans</Link>
            <Link href="/?claim" className="btn-ghost btn-lg">Claim your spot</Link>
            <Link href="/demo" className="btn-ghost btn-lg">See a sample page</Link>
          </div>
        </section>
        <TrustStats />
        <FoundingOffer founding={plans?.founding} launchOffer={plans?.launchOffer} />
        <CustomerStories />
        <HowItWorks audience="business" />
        <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="surface p-6">
              <span className="size-11 rounded-2xl grid place-items-center bg-[rgb(45_226_196/.1)] text-[var(--color-teal)]"><f.icon size={20} /></span>
              <h3 className="font-semibold mt-4">{f.title}</h3>
              <p className="text-sm muted mt-1">{f.body}</p>
            </div>
          ))}
        </section>
        <section className="space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-bold">Brands: your landmark is waiting</h2>
            <p className="muted mt-2">We’ve built sample showcase plots for well-known organisations to show what’s possible. They’re clearly labelled as unclaimed and not affiliated. If one is yours, verify with your work email and make it official, or ask us to remove it.</p>
          </div>
          {strip.plots.length > 0 && <PlotGrid plots={strip.plots} reservedBadge={strip.reservedBadge} />}
          <div className="surface p-6 flex flex-col md:flex-row gap-4 md:items-center">
            <div className="flex-1">
              <h3 className="text-xl font-bold">Claim a landmark</h3>
              <p className="muted text-sm mt-1">
                {claimFree
                  ? 'Find your organisation on the map, press “Claim it free”, verify with an email at your company’s domain (or a DNS record), and the plot becomes your verified page at once.'
                  : 'Find your organisation on the map, press “Claim it”, verify with an email at your company’s domain, and the plot becomes yours, with 3 months of the Brand plan included.'}
              </p>
            </div>
            <Link href="/explore?tab=showcase" className="btn-gold btn-lg">Find your landmark</Link>
          </div>
        </section>
        {business && (
          <section aria-labelledby="business-price" className="surface p-6 md:p-8 flex flex-col md:flex-row gap-4 md:items-center">
            <div className="flex-1">
              <h2 id="business-price" className="text-2xl font-bold">FlatMeta Business</h2>
              <p className="muted mt-1">
                {usd(business.month)}/month, or {usd(business.year)}/year (2 months free). {claimFree ? 'Your verified company page itself stays free.' : ''}
              </p>
              {plans?.launchOffer && <p className="text-sm text-[var(--color-gold)] mt-2">{plans.launchOffer}</p>}
            </div>
            <Link href="/pricing#business" className="btn-primary btn-lg">See what’s included</Link>
          </section>
        )}
        <Faq claimFree={claimFree} />
        <PaymentTrust />
      </div>
    </PageShell>
  );
}
