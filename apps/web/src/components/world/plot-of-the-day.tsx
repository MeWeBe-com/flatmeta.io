'use client';

import { useEffect, useState } from 'react';
import { Sun } from 'lucide-react';
import { api } from '@/lib/api';

export interface PlotOfTheDayPick {
  day: string;
  score: number;
  plot: { id: string; slug: string; title: string; thumbUrl: string | null; coverImageUrl: string | null; countryCode: string | null; centerLat: number; centerLng: number; ownerUsername: string | null };
}

/** Y3.0: today's Plot of the Day on the map (the plot people loved most in the last 24 hours). Hidden when none. */
export function PlotOfTheDay({ onOpen }: { onOpen: (plotId: string, at: { lat: number; lng: number }) => void }) {
  const [pick, setPick] = useState<PlotOfTheDayPick | null>(null);
  useEffect(() => {
    api<{ pick: PlotOfTheDayPick | null }>('/game/plot-of-the-day').then((r) => setPick(r.pick)).catch(() => undefined);
  }, []);
  if (!pick) return null;
  const p = pick.plot;
  return (
    <section aria-label="Plot of the Day" className="glass rounded-2xl p-3" data-testid="plot-of-the-day">
      <h2 className="text-sm font-semibold inline-flex items-center gap-2 text-[var(--color-gold)]"><Sun size={14} /> Plot of the Day</h2>
      <button type="button" className="mt-2 w-full text-left rounded-xl px-2 py-1.5 hover:bg-white/5 flex items-center gap-2" onClick={() => onOpen(p.id, { lat: p.centerLat, lng: p.centerLng })}>
        {p.thumbUrl && <img src={p.thumbUrl} alt="" className="size-10 rounded-lg object-cover shrink-0" onError={(e) => (e.currentTarget.style.display = 'none')} />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm truncate">{p.title}</span>
          <span className="block text-xs muted truncate">{p.ownerUsername ? `by @${p.ownerUsername} · ` : ''}most loved today</span>
        </span>
      </button>
    </section>
  );
}
