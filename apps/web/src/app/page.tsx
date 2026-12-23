import type { Metadata } from 'next';
import { API_INTERNAL_URL } from '@/lib/internal';
import { Suspense } from 'react';
import { WorldExperience } from '@/components/world/world-experience';
import { HomeFirstPaint } from '@/components/world/home-first-paint';
import { JsonLd, withSocial } from '@/lib/seo';
import { SITE_URL } from '@/lib/config';
import { t } from '@/lib/i18n';
import Link from 'next/link';
import { COMPARE_PAGES, FOR_PAGES } from '@/lib/landing';

// The map takes ?at=, ?plot=, ?dm= … parameters: they all describe the same page.
export const metadata: Metadata = withSocial({ alternates: { canonical: '/' } });

/** The home page's one readable paragraph for people using screen readers, search engines and AI assistants. */
const HOME_INTRO =
  'FlatMeta is a shared world map. Claim a plot at your real address and get a page that people and AI assistants can read, published as schema.org data and listed in our sitemaps and llms.txt. Your first square is free; see pricing for business features. FlatMeta works alongside your Google Business Profile and social accounts.';

/** Hidden until focused, then shown top left (the layout's skip-link pattern). */
const HIDDEN_LINK = 'sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] btn-primary';

async function getStats() {
  try {
    const res = await fetch(`${API_INTERNAL_URL}/v1/world/stats`, { next: { revalidate: 60 } });
    return res.ok ? ((await res.json()) as { plots: number; showcase: number; countries: number; explorers: number }) : null;
  } catch {
    return null;
  }
}

export default async function Home() {
  const stats = await getStats();
  return (
    <main id="main">
      {/* G15c: site name and search box for search engines and agents. */}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'FlatMeta',
          url: SITE_URL,
          description: 'A shared world map where people, businesses and brands own land.',
          potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/explore?q={search_term_string}` }, 'query-input': 'required name=search_term_string' },
        }}
      />
      {/* The map reads its URL (?at=, ?plot=…), so it renders in the browser; the server sends a real first screen. */}
      {/* GL8: exactly one <h1> on the home page, before and after the map loads (the first screen shows the same words). */}
      <h1 className="sr-only">{t('app.tagline')}</h1>
      {/* Site fixes 9 Dec 2026 (fix 2, carried over from 1, 6 and 8 Dec): the pages written for each audience and the
          comparisons are linked from the home page in server-rendered HTML outside the map, so crawlers reach them.
          Visually hidden like the <h1> above (the map is the first screen); each link shows when a keyboard user tabs to it,
          like the skip link. */}
      <nav aria-labelledby="who-for">
        <h2 id="who-for" className="sr-only">Who FlatMeta is for</h2>
        {/* Site fixes 10 Dec 2026 (fix 2): a short intro telling a business what it gets, in the server-rendered HTML. */}
        <p className="sr-only">{HOME_INTRO}</p>
        <ul>
          {FOR_PAGES.map((p) => (
            <li key={p.slug}>
              <Link href={`/for/${p.slug}`} className={HIDDEN_LINK}>{p.chip}</Link>
            </li>
          ))}
          {COMPARE_PAGES.map((c) => (
            <li key={c.slug}>
              <Link href={`/compare/${c.slug}`} className={HIDDEN_LINK}><span className="sr-only">Compare: </span>FlatMeta vs {c.other}</Link>
            </li>
          ))}
        </ul>
      </nav>
      <Suspense fallback={<HomeFirstPaint stats={stats} />}>
        <WorldExperience stats={stats} />
      </Suspense>
    </main>
  );
}
