import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageShell } from '@/components/site-chrome';
import { BrandsDirectory, type BrandCitiesRes, type BrandsRes } from '@/components/brands-directory';
import { serverApi } from '@/lib/server-api';
import { SITE_URL } from '@/lib/config';
import { Breadcrumbs, siteTitle, withSocial } from '@/lib/seo';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string; page?: string }> };

/** The city behind a /brands/city/<slug> URL: only cities the API lists (three or more public company plots). */
async function findCity(slug: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const res = await serverApi<BrandCitiesRes>('/brands/cities', { auth: false, revalidate: 300 }).catch(() => null);
  const city = res?.cities.find((c) => c.slug === slug);
  return city && city.count >= 3 ? city : null;
}

const CITY_STATES = new Set(['Singapore', 'Hong Kong', 'Luxembourg', 'Monaco']);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = Math.max(1, Math.min(500, Number((await searchParams).page) || 1));
  const city = await findCity(slug);
  if (!city) return { title: 'Not found' };
  return withSocial({
    // A city-state also has a country page (/brands/sg), so its city page needs its own title.
    title: siteTitle(`${CITY_STATES.has(city.name) ? `${city.name} city company map` : `Companies in ${city.name}`} on FlatMeta${page > 1 ? ` · page ${page}` : ''}`),
    description: `${city.count} companies headquartered in or near ${city.name} have land reserved next to their headquarters on the FlatMeta world map. Each plot is unclaimed until the company verifies it.`,
    // Like /brands/<cc>: each page of the list is its own canonical URL; the search box (?q=) is not.
    alternates: { canonical: `${SITE_URL}/brands/city/${city.slug}${page > 1 ? `?page=${page}` : ''}` },
  });
}

export default async function BrandsCityPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const city = await findCity(slug);
  if (!city) notFound();
  const { q, page: p } = await searchParams;
  const page = Math.max(1, Math.min(500, Number(p) || 1));
  const qs = new URLSearchParams({ city: city.name, page: String(page), ...(q ? { q: q.slice(0, 80) } : {}) });
  const data = await serverApi<BrandsRes>(`/brands?${qs}`, { auth: false, revalidate: 300 }).catch(() => null);
  if (!data) notFound();
  return (
    <PageShell>
      <Breadcrumbs
        trail={[
          { name: 'Companies', path: '/brands' },
          { name: city.name, path: `/brands/city/${city.slug}` },
          ...(page > 1 ? [{ name: `Page ${page}`, path: `/brands/city/${city.slug}?page=${page}` }] : []),
        ]}
      />
      <div id="main">
        <BrandsDirectory data={data} city={city} q={q} page={page} />
      </div>
    </PageShell>
  );
}
