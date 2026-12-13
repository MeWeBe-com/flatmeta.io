import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/site-chrome';
import { API_INTERNAL_URL } from '@/lib/internal';
import { API_DOCS_URL, CONTACT_EMAIL, MCP_URL, SITE_HOST, SITE_URL } from '@/lib/config';
import { Breadcrumbs, COMPANY_LEGAL_NAME, JsonLd, ORG_ID, siteTitle, withSocial } from '@/lib/seo';

export const metadata: Metadata = withSocial({
  title: siteTitle('FlatMeta facts'),
  description: 'Short, citable facts about FlatMeta: what it is, how land works, prices, companies on the map, data sources, and live numbers.',
  alternates: { canonical: `${SITE_URL}/about/facts` },
});
export const revalidate = 3600;

async function stats() {
  try {
    const res = await fetch(`${API_INTERNAL_URL}/v1/world/stats`, { next: { revalidate: 3600 } });
    return res.ok ? ((await res.json()) as { plots: number; showcase: number; countries: number; explorers: number; cells: number }) : null;
  } catch {
    return null;
  }
}

const FACTS: [string, string][] = [
  ['What it is', 'FlatMeta is a shared world map where people, businesses and brands own land. Each plot is a rectangle of real-world grid cells with its own mini-page.'],
  ['What it is not', 'Not a VR world, not an NFT or blockchain product, and not a 3D digital twin. It runs in any web browser, on phones too.'],
  ['Land', 'The map is divided into cells of about 120–190 m. A plot is a rectangle of cells. Everyone gets free squares to start; big-city centres cost more than the countryside.'],
  ['Plots', `A plot has a public page (${SITE_HOST}/p/<name>) with a cover, description, links, gallery, guestbook, visitor count, open-house times and optional custom HTML, which runs sandboxed on a separate site.`],
  ['People', `Explorers walk the map as avatars, chat with people nearby, wave, follow and join clans. Everyone has a link: ${SITE_HOST}/@<handle>.`],
  ['Companies', 'Land is reserved for many companies next to their public headquarters. Each such plot reads “Reserved for <Company>, not affiliated with FlatMeta” until the company claims it, verified by work email or a DNS record.'],
  ['Prices', 'Free to start. Plus, Business and Brand subscriptions, and one-time land, boosts and design packs. Current prices are on the pricing page.'],
  ['For AI assistants and agents', 'A REST API with OpenAPI, an MCP server, and llms.txt. Agents can search, find nearby places and claim land; paid land always goes through a checkout link for the person.'],
  ['Data sources', 'Company facts (name, website, headquarters) come from Wikidata (CC0). Plot content is written by its owners. Map tiles: OpenFreeMap (OpenStreetMap data).'],
  // 13 Dec report fix 4: the company details in the body, not only in the footer.
  ['Operator', `FlatMeta is made by ${COMPANY_LEGAL_NAME} (company no. 13864849, registered in England and Wales), 167-169 Great Portland Street, London W1W 5PF. Contact: ${CONTACT_EMAIL}.`],
];

export default async function FactsPage() {
  const s = await stats();
  const updated = new Date().toISOString().slice(0, 10);
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: 'About', path: '/about' }, { name: 'Facts', path: '/about/facts' }]} />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'AboutPage',
          name: 'FlatMeta facts',
          url: `${SITE_URL}/about/facts`,
          description: FACTS[0]![1],
          about: { '@id': ORG_ID },
        }}
      />
      <article id="main" className="max-w-3xl space-y-8">
        <header className="space-y-2">
          <h1 className="text-4xl font-bold">FlatMeta facts</h1>
          <p className="muted">Short facts you can quote, with live numbers below.</p>
        </header>
        {s && (
          <section aria-label="Live numbers" className="space-y-2">
            {/* 12 Dec report fix 2: each label says exactly what the API counts (routes/live.ts /v1/world/stats). */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Plots claimed by people and businesses', s.plots],
                ['Company plots reserved', s.showcase],
                ['Countries with land', s.countries],
                ['Registered explorers', s.explorers],
              ].map(([label, n]) => (
                <div key={label} className="surface p-4">
                  <div className="text-2xl font-bold tabular-nums">{Number(n).toLocaleString('en')}</div>
                  <div className="text-xs muted">{label}</div>
                </div>
              ))}
            </div>
            <p className="text-sm muted" data-testid="facts-as-of">
              Figures as of {updated}, updated every hour. Plots on the map in total (claimed plus reserved company plots):{' '}
              {(s.plots + s.showcase).toLocaleString('en')}.
            </p>
          </section>
        )}
        <dl className="space-y-4">
          {FACTS.map(([term, text]) => (
            <div key={term} className="surface p-5">
              <dt className="font-semibold">{term}</dt>
              <dd className="muted mt-1">{text}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm muted">
          More: <Link className="underline" href="/about">how it works</Link> · <Link className="underline" href="/brands">companies on FlatMeta</Link> ·{' '}
          <a className="underline" href={API_DOCS_URL}>API docs</a> · <a className="underline" href={MCP_URL}>MCP</a> · <a className="underline" href="/llms.txt">llms.txt</a>
        </p>
      </article>
    </PageShell>
  );
}
