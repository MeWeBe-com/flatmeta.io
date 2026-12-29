import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageShell } from '@/components/site-chrome';
import { Breadcrumbs, withSocial } from '@/lib/seo';
import { serverApi } from '@/lib/server-api';
import Link from 'next/link';
import type { Country } from '@/lib/types';
import { LeaderboardClient } from './leaderboard-client';

export const metadata: Metadata = withSocial({ title: 'Leaderboards', description: 'The top explorers, landholders and most-loved plots on FlatMeta, by week, all time and by country.', alternates: { canonical: '/leaderboards' } });

/** Y3.0: today's Plot of the Day (GET /v1/game/plot-of-the-day). The home page keeps its live look (29 Dec), so it shows here. */
export interface PlotOfTheDayPick {
  day: string;
  score: number;
  plot: { id: string; slug: string; title: string; thumbUrl: string | null; coverImageUrl: string | null; countryCode: string | null; centerLat: number; centerLng: number; ownerUsername: string | null };
}

type WeeklyTop = { week: string; rows: { rank: number; xp: number; user: { id: string; username: string; displayName: string; level: number } | null }[] };

export default async function LeaderboardsPage() {
  const [countries, potd, weekly] = await Promise.all([
    serverApi<{ countries: Country[] }>('/countries', { auth: false, revalidate: 600 }).catch(() => null),
    // Y3.0: the daily and weekly loops (brief §8).
    serverApi<{ pick: PlotOfTheDayPick | null }>('/game/plot-of-the-day', { auth: false, revalidate: 60 }).catch(() => null),
    serverApi<WeeklyTop>('/game/weekly-top', { auth: false, revalidate: 600 }).catch(() => null),
  ]);
  const pick = potd?.pick ?? null;
  const top10 = (weekly?.rows ?? []).filter((r) => r.user);
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: 'Leaderboards', path: '/leaderboards' }]} />
      <div id="main" className="space-y-8">
        <div>
          <h1 className="text-4xl md:text-5xl font-bold">Leaderboards</h1>
          <p className="muted mt-2">Weekly boards reset every Monday. Top 10 each week earn a badge. XP can’t be bought.</p>
        </div>
        {(pick || top10.length > 0) && (
          <div className="grid md:grid-cols-2 gap-4">
            {pick && (
              <section aria-labelledby="potd" className="surface p-5" data-testid="leaderboards-potd">
                <h2 id="potd" className="text-xl font-bold text-[var(--color-gold)]">Plot of the Day</h2>
                <p className="text-sm muted mt-1">The plot people loved most in the last 24 hours. Its owner gets 100 XP and a badge.</p>
                <Link href={`/p/${pick.plot.slug}`} className="mt-3 flex items-center gap-3 rounded-xl hover:bg-white/5 p-2 -m-2">
                  {pick.plot.thumbUrl && <img src={pick.plot.thumbUrl} alt="" className="size-14 rounded-xl object-cover" />}
                  <span className="min-w-0">
                    <span className="block font-semibold truncate">{pick.plot.title}</span>
                    {pick.plot.ownerUsername && <span className="block text-xs muted">by @{pick.plot.ownerUsername}</span>}
                  </span>
                </Link>
              </section>
            )}
            {top10.length > 0 && (
              <section aria-labelledby="top10" className="surface p-5" data-testid="leaderboards-top10">
                <h2 id="top10" className="text-xl font-bold">Last week’s Top 10</h2>
                <p className="text-sm muted mt-1">The explorers with the most XP last week. Each gets the Top 10 badge.</p>
                <ol className="mt-3 space-y-1 text-sm">
                  {top10.map((r) => (
                    <li key={r.user!.id} className="flex items-center gap-2">
                      <span className="w-6 text-right font-display font-bold muted">{r.rank}</span>
                      <Link href={`/u/${r.user!.username}`} className="flex-1 truncate hover:underline">{r.user!.displayName}</Link>
                      <span className="muted text-xs">{r.xp.toLocaleString('en')} XP</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}
        <Suspense>
          <LeaderboardClient countries={countries?.countries ?? []} />
        </Suspense>
      </div>
    </PageShell>
  );
}
