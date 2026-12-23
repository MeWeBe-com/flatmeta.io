import Link from 'next/link';
import { t } from '@/lib/i18n';
import { MIN_EXPLORERS_SHOWN } from '@/lib/social-proof';
import { MEWEBE_NETWORK_BADGE_URL } from '@/lib/config';

type Stats = { plots: number; showcase: number; countries: number; explorers: number } | null;

/**
 * The home page's first screen (M2). Rendered on the server, so phones see the headline, the numbers and real links
 * as soon as the HTML arrives, before any JavaScript runs; the interactive map loads after it and replaces it.
 * No hooks and no client APIs: it is also the Suspense fallback, and the backdrop while MapLibre starts (`behind`).
 */
export function HomeFirstPaint({ stats, behind = false }: { stats: Stats; behind?: boolean }) {
  const n = (x: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(x);
  return (
    // Behind the map controls it is decoration only (no links, not tappable, hidden from assistive tech), but it keeps the same headline
    // in the same place, so the first screen doesn't flash empty between the HTML and the map.
    <div className="fixed inset-0 overflow-hidden bg-[var(--bg)]" data-testid="home-first-paint" aria-hidden={behind || undefined} style={behind ? { pointerEvents: 'none', userSelect: 'none' } : undefined}>
      {/* A faint world grid instead of an empty navy rectangle. */}
      <div
        className="absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            'radial-gradient(ellipse at 50% 45%, rgb(45 226 196 / .16), transparent 60%), linear-gradient(rgb(45 226 196 / .07) 1px, transparent 1px), linear-gradient(90deg, rgb(45 226 196 / .07) 1px, transparent 1px)',
          backgroundSize: '100% 100%, 48px 48px, 48px 48px',
        }}
      />
        <div className="relative h-full grid place-items-center px-4 text-center">
          <div className="max-w-xl">
            {/* GL8: the page's one <h1> is in app/page.tsx, outside Suspense, so the raw HTML and the hydrated page both have exactly one. */}
            <p className="font-display font-bold text-3xl sm:text-5xl leading-tight" aria-hidden="true">{t('app.tagline')}</p>
            <p className="muted mt-3 text-base sm:text-lg">Explore glowing plots around the globe, meet people nearby, and claim your own land. Your first square is free.</p>
            {stats && (
              <p className="mt-4 text-sm muted">
                {n(stats.plots + stats.showcase)} plots on the map · {stats.countries} countries with land
                {stats.explorers >= MIN_EXPLORERS_SHOWN && <> · {n(stats.explorers)} registered explorers</>}
              </p>
            )}
            {!behind && (
            <nav className="mt-6 flex flex-wrap justify-center gap-2" aria-label="Start here">
              {/* R3c: one clear first action, then the 30-second demo for people who want to see before they claim. */}
              <Link href="/?claim" className="btn-primary min-h-11">Claim your free plot</Link>
              <Link href="/demo" className="btn-ghost min-h-11">See a 30-second demo</Link>
              <Link href="/explore" className="btn-ghost min-h-11">Explore places</Link>
            </nav>
            )}
            <p className="mt-6 text-xs muted" role="status">Loading the live map…</p>
            {/* MeWeBe network link on / (replaces the nginx sub_filter badge, nginx.ssl.conf_mwbbadge). In the server HTML. */}
            <p className="mt-3 text-xs muted">
              <a className="underline" href={MEWEBE_NETWORK_BADGE_URL} data-testid="mewebe-network-link">Part of the MeWeBe network</a>
            </p>
          </div>
        </div>
    </div>
  );
}
