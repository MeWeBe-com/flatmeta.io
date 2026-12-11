import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/site-chrome';
import { Breadcrumbs, siteTitle, withSocial } from '@/lib/seo';
import { GUIDES, guidesIndexable } from '@/lib/guides';

/** Site fixes 11 Dec 2026 (fix 3): the guides index. noindex until the first guide is published. */
const TITLE = 'Guides for local businesses';
const DESCRIPTION = 'Short, dated guides on keeping your business details right on Google, Apple Maps, social apps and AI assistants.';

export const metadata: Metadata = withSocial({
  title: siteTitle(TITLE),
  description: DESCRIPTION,
  alternates: { canonical: '/guides' },
  openGraph: { title: TITLE, description: DESCRIPTION },
  ...(guidesIndexable() ? {} : { robots: { index: false, follow: true } }),
});

export default function GuidesPage() {
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: 'Guides', path: '/guides' }]} />
      <div id="main" className="max-w-3xl space-y-8">
        <header className="space-y-3">
          <h1 className="text-4xl md:text-5xl font-bold">{TITLE}</h1>
          <p className="muted text-lg">{DESCRIPTION}</p>
        </header>
        {GUIDES.length > 0 ? (
          <ul className="space-y-4" data-testid="guides-list">
            {GUIDES.map((g) => (
              <li key={g.slug} className="surface p-5">
                <h2 className="font-semibold text-lg"><Link className="underline" href={`/guides/${g.slug}`}>{g.title}</Link></h2>
                <p className="text-sm muted mt-1"><time dateTime={g.date}>{g.date}</time></p>
                <p className="muted mt-1">{g.summary}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="surface p-5 muted" data-testid="guides-empty">The first guides are on their way.</p>
        )}
        <p className="muted">
          Run a café, shop or studio? See <Link className="underline" href="/for/local-businesses">FlatMeta for local businesses</Link>.
        </p>
      </div>
    </PageShell>
  );
}
