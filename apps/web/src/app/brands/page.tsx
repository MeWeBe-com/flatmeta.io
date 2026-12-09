import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/site-chrome';
import { BrandsDirectory, type BrandCitiesRes, type BrandsRes } from '@/components/brands-directory';
import { serverApi } from '@/lib/server-api';
import { SITE_URL } from '@/lib/config';
import { Breadcrumbs, siteTitle, withSocial } from '@/lib/seo';

type Props = { searchParams: Promise<{ q?: string; page?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const page = Math.max(1, Math.min(500, Number((await searchParams).page) || 1));
  return withSocial({
    title: siteTitle(`Companies on FlatMeta${page > 1 ? ` · page ${page}` : ''}`),
    description: 'Companies with land reserved next to their headquarters on the FlatMeta world map. Claim your company’s plot with your work email or a DNS record.',
    // M7: each page of the list is its own canonical URL, so every company on it stays crawlable.
    alternates: { canonical: `${SITE_URL}/brands${page > 1 ? `?page=${page}` : ''}` },
  });
}

export default async function BrandsPage({ searchParams }: Props) {
  const { q, page: p } = await searchParams;
  const page = Math.max(1, Math.min(500, Number(p) || 1));
  const qs = new URLSearchParams({ page: String(page), ...(q ? { q: q.slice(0, 80) } : {}) });
  const [list, cityList] = await Promise.all([
    serverApi<BrandsRes>(`/brands?${qs}`, { auth: false, revalidate: 300 }).catch(() => null),
    serverApi<BrandCitiesRes>('/brands/cities', { auth: false, revalidate: 300 }).catch(() => null),
  ]);
  const data = list ?? { brands: [], hasMore: false, countries: [] };
  const cities = cityList?.cities ?? [];
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: 'Companies', path: '/brands' }, ...(page > 1 ? [{ name: `Page ${page}`, path: `/brands?page=${page}` }] : [])]} />
      <div id="main">
        <BrandsDirectory data={data} q={q} page={page} />
        {/* /brands/city/<slug>: every city with at least three companies (names only: a city can span country codes). */}
        {cities.length > 0 && (
          <nav aria-labelledby="brands-cities" className="mt-10 space-y-3">
            <h2 id="brands-cities" className="text-xl font-semibold">Browse by city</h2>
            <ul className="flex flex-wrap gap-2" data-testid="brands-cities">
              {cities.map((c) => (
                <li key={c.slug}>
                  <Link href={`/brands/city/${c.slug}`} className="chip tap normal-case tracking-normal">
                    {c.name} · {c.count}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </PageShell>
  );
}
