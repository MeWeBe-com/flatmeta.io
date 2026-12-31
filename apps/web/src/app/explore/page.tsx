import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PageShell } from '@/components/site-chrome';
import { serverApi } from '@/lib/server-api';
import { Breadcrumbs, withSocial } from '@/lib/seo';
import type { Country, Plot } from '@/lib/types';
import { ExploreClient } from './explore-client';

const PER_PAGE = 24;
type Props = { searchParams: Promise<{ page?: string }> };
const pageOf = (p?: string) => Math.max(1, Math.min(500, Math.floor(Number(p)) || 1));

/**
 * S4: /explore is paginated for search engines: ?page=N lists the next 24 trending plots, with rel=prev/next and plain
 * (hidden) links and its own canonical URL; people see only Load more (30 Dec 2026). Sorting, filters and search stay in the page (they all share /explore's canonical).
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const page = pageOf((await searchParams).page);
  return withSocial({
    title: page > 1 ? `Explore plots · page ${page}` : 'Explore plots',
    description: 'Discover trending, new and most-loved plots on FlatMeta, plus showcase brands and local businesses from around the world.',
    alternates: { canonical: page > 1 ? `/explore?page=${page}` : '/explore' },
  });
}

export default async function ExplorePage({ searchParams }: Props) {
  const page = pageOf((await searchParams).page);
  const [plots, countries] = await Promise.all([
    serverApi<{ plots: Plot[]; nextCursor: number | null }>(`/plots?sort=trending&limit=${PER_PAGE}&cursor=${(page - 1) * PER_PAGE}`, { auth: false, revalidate: 60 }).catch(() => null),
    serverApi<{ countries: Country[] }>('/countries', { auth: false, revalidate: 600 }).catch(() => null),
  ]);
  // Past the last page: a real 404, not an empty list.
  if (page > 1 && plots && plots.plots.length === 0) notFound();
  const hasMore = plots?.nextCursor != null;
  return (
    <PageShell wide>
      <Breadcrumbs trail={[{ name: 'Explore', path: '/explore' }, ...(page > 1 ? [{ name: `Page ${page}`, path: `/explore?page=${page}` }] : [])]} />
      <div id="main" className="space-y-8">
        <div>
          <h1 className="text-4xl md:text-5xl font-bold">Explore the <span className="text-gradient">living map</span></h1>
          <p className="muted mt-2 max-w-2xl">Plots made by explorers, creators, local businesses and showcase brands. Like the ones you love, wave at neighbours and sign guestbooks to earn XP.</p>
          {/* 0008: the walk found no way to claim from /explore; one clear action, the same as the home page. */}
          <div className="mt-4 flex flex-wrap gap-2" data-testid="explore-cta">
            <Link href="/?claim" className="btn-primary min-h-11">Claim your free plot</Link>
            <Link href="/" className="btn-ghost min-h-11">Open the live map</Link>
          </div>
        </div>
        <Suspense>
          <ExploreClient initial={plots?.plots ?? []} countries={countries?.countries ?? []} page={page} />
        </Suspense>
        {/* 30 Dec 2026: people page with Load more only. Search engines still reach every page: rel=prev/next in the
            head (React puts <link> there) and plain links in the HTML, hidden from people (the `hidden` attribute). */}
        {page > 1 && <link rel="prev" href={page === 2 ? '/explore' : `/explore?page=${page - 1}`} />}
        {hasMore && <link rel="next" href={`/explore?page=${page + 1}`} />}
        {(page > 1 || hasMore) && (
          <nav hidden aria-label="Pages" data-testid="explore-crawl-links">
            {page > 1 && <a rel="prev" href={page === 2 ? '/explore' : `/explore?page=${page - 1}`}>Previous page</a>}
            {hasMore && <a rel="next" href={`/explore?page=${page + 1}`}>Next page</a>}
          </nav>
        )}
      </div>
    </PageShell>
  );
}
