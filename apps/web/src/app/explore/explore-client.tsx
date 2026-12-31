'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { api } from '@/lib/api';
import type { Country, Plot } from '@/lib/types';
import { EmptyState, PlotGrid, Spinner, clsx } from '@/components/ui';
import { ChipStrip } from '@/components/chip-strip';

const TABS = [
  { key: 'trending', label: 'Trending', q: 'sort=trending' },
  { key: 'new', label: 'New', q: 'sort=new' },
  { key: 'loved', label: 'Most loved', q: 'sort=loved' },
  { key: 'showcase', label: 'Showcase', q: 'kind=showcase&sort=loved' },
  { key: 'business', label: 'Businesses', q: 'kind=business&sort=trending' },
];
const PER_BATCH = 24;
/** A refresh of ?page=N rebuilds the list from the top up to this many pages; deeper links start at their own page. */
const MAX_RESTORE_PAGES = 10;
const SCROLL_KEY = 'fm-explore-scroll';
// Keyed by the exact URL (?page=N): a visitor arriving on page 3 from a search engine never jumps to another page's spot.
const readScroll = () => {
  try {
    return sessionStorage.getItem(`${SCROLL_KEY}:${window.location.search}`);
  } catch {
    return null;
  }
};
const writeScroll = (v: string) => {
  try {
    sessionStorage.setItem(`${SCROLL_KEY}:${window.location.search}`, v);
  } catch {
    /* storage blocked */
  }
};
const CATEGORIES = ['food & drink', 'technology', 'culture', 'sport', 'music', 'arts', 'travel', 'education', 'nature', 'shopping', 'community'];

export function ExploreClient({ initial, countries, page = 1 }: { initial: Plot[]; countries: Country[]; page?: number }) {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get('tab') ?? 'trending';
  const country = params.get('country') ?? '';
  const category = params.get('category') ?? '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const [plots, setPlots] = useState<Plot[]>(initial);
  // S4: ?page=N starts the list at plot (N-1)×24 (the server rendered that page; filters start again from the top).
  const base = (page - 1) * PER_BATCH;
  const [next, setNext] = useState<number | null>(initial.length >= PER_BATCH ? base + PER_BATCH : null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const filtered = !!(params.get('tab') || country || category || params.get('q'));
  // 30 Dec 2026: the list reloads when a tab, filter or search changes, never when only ?page= changes (Load more
  // writes it with replaceState, and that must not reset the list).
  const filterKey = `${tab}|${country}|${category}|${params.get('q') ?? ''}`;
  const currentKey = useRef(filterKey);
  useEffect(() => {
    currentKey.current = filterKey;
  }, [filterKey]);
  const query = (cursor: number, limit = PER_BATCH) => {
    const t = TABS.find((x) => x.key === tab) ?? TABS[0]!;
    const parts = [t.q, `limit=${limit}`, `cursor=${cursor}`];
    if (country) parts.push(`country=${country}`);
    if (category) parts.push(`category=${encodeURIComponent(category)}`);
    if (params.get('q')) parts.push(`q=${encodeURIComponent(params.get('q')!)}`);
    return `/plots?${parts.join('&')}`;
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        if (!filtered && page > 1 && page <= MAX_RESTORE_PAGES) {
          // Refresh or back on ?page=N (written by Load more): show batches 1..N again, then the same scroll position.
          const all: Plot[] = [];
          let cursor = 0;
          let nextCursor: number | null = null;
          while (cursor < page * PER_BATCH) {
            const r = await api<{ plots: Plot[]; nextCursor: number | null }>(query(cursor, Math.min(48, page * PER_BATCH - cursor)));
            all.push(...r.plots);
            nextCursor = r.nextCursor;
            if (r.nextCursor === null) break;
            cursor = r.nextCursor;
          }
          if (!alive) return;
          setPlots(all);
          setNext(nextCursor);
          const y = Number(readScroll());
          if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
          return;
        }
        const r = await api<{ plots: Plot[]; nextCursor: number | null }>(query(filtered ? 0 : base));
        if (!alive) return;
        setPlots(r.plots);
        setNext(r.nextCursor);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  // Remember where the visitor was, so a refresh of ?page=N comes back to the same spot.
  useEffect(() => {
    const save = () => writeScroll(String(Math.round(window.scrollY)));
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, []);

  const set = (k: string, v: string) => {
    const sp = new URLSearchParams(params.toString());
    if (v) sp.set(k, v);
    else sp.delete(k);
    sp.delete('page'); // a new tab, filter or search starts again at the first batch
    const qs = sp.toString();
    router.replace(qs ? `/explore?${qs}` : '/explore', { scroll: false });
  };
  const more = async () => {
    if (next === null || loadingMore) return;
    setLoadingMore(true);
    const asked = filterKey;
    try {
      const from = next;
      const r = await api<{ plots: Plot[]; nextCursor: number | null }>(query(from));
      // The tab or a filter changed while this batch was on its way: it belongs to the old list, drop it.
      if (currentKey.current !== asked) return;
      setPlots((p) => [...p, ...r.plots]);
      setNext(r.nextCursor);
      // The default list keeps its place in the URL (?page=N, the same pages search engines see), without a reload.
      if (!filtered) window.history.replaceState(window.history.state, '', `/explore?page=${Math.floor(from / PER_BATCH) + 1}`);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row gap-3 md:items-center">
        {/* M6: the sort tabs and the categories are sideways strips on phones (snap, faded edges, the active one in view). */}
        <div className="min-w-0 p-1 surface rounded-full">
          <ChipStrip label="Sort" wrapFrom="never" current={tab} className="gap-1">
            {TABS.map((t) => (
              <button key={t.key} aria-pressed={tab === t.key} onClick={() => set('tab', t.key === 'trending' ? '' : t.key)} className={clsx('tap justify-center px-4 h-9 rounded-full text-sm whitespace-nowrap transition', tab === t.key ? 'bg-[var(--color-teal)] text-[#04141a] font-semibold' : 'muted hover:text-[var(--text)]')}>
                {t.label}
              </button>
            ))}
          </ChipStrip>
        </div>
        <form className="relative md:ml-auto md:w-72" onSubmit={(e) => { e.preventDefault(); set('q', q); }}>
          <Search size={16} className="absolute left-3 top-3 muted" />
          <input className="input pl-9" placeholder="Search plots" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <select className="input md:w-48" value={country} onChange={(e) => set('country', e.target.value)} aria-label="Country">
          <option value="">All countries</option>
          {countries.filter((c) => c.plotCount + c.showcaseCount > 0).map((c) => (
            <option key={c.code} value={c.code}>{c.flag} {c.name}</option>
          ))}
        </select>
      </div>
      <ChipStrip label="Categories" current={category}>
        {CATEGORIES.map((c) => (
          <button key={c} aria-pressed={category === c} onClick={() => set('category', category === c ? '' : c)} className={clsx('chip tap h-8 px-3 normal-case tracking-normal text-xs', category === c && 'chip-teal')}>
            {c.charAt(0).toUpperCase() + c.slice(1)}
          </button>
        ))}
      </ChipStrip>
      {loading && !plots.length ? (
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton aspect-[3/4]" />)}</div>
      ) : (
        <>
          <h2 className="sr-only">Plots</h2>
          <PlotGrid plots={plots} empty={<EmptyState title="Nothing here yet" body="Try another filter, or claim the first plot yourself." />} />
        </>
      )}
      {loading && plots.length > 0 && <div className="text-center"><Spinner /></div>}
      {next !== null && !loading && (
        <div className="text-center">
          <button className="btn-ghost min-h-11" onClick={() => void more()} disabled={loadingMore} aria-busy={loadingMore} data-testid="explore-load-more">
            {loadingMore ? <><Spinner /> Loading…</> : 'Load more'}
          </button>
        </div>
      )}
    </div>
  );
}
