'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { MAP_ATTRIBUTION, MEWEBE_NETWORK_BADGE_URL } from '@/lib/config';

/**
 * The map data credits (OpenStreetMap, the tile provider) behind an ⓘ button in the bottom control bar (M4). MapLibre's
 * own attribution box sat on top of Claim land on phones; this one is part of the bar and opens on demand.
 */
export function MapAttribution() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={root} className="relative flex items-center gap-2">
      {/* 0021 follow-up: the MeWeBe network link stays on screen after the map has drawn (it used to show only while
          loading, then sat behind the credits button). On phones and short landscape screens the site and Help menus carry it,
          so the narrow control column never grows off screen. */}
      <a
        className="glass rounded-full h-11 px-3 hidden sm:flex items-center text-xs muted hover:text-[var(--text)] whitespace-nowrap fm-hide-short"
        href={MEWEBE_NETWORK_BADGE_URL}
        data-testid="mewebe-network-corner"
      >
        Part of the MeWeBe network
      </a>
      <button type="button" className="glass rounded-full icon-btn" aria-label="Map data credits" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <Info size={18} />
      </button>
      {open && (
        <p id={id} role="note" className="absolute bottom-0 right-full mr-2 w-max max-w-[min(18rem,calc(100vw-5rem))] surface px-3 py-2 text-xs shadow-xl">
          {MAP_ATTRIBUTION}
        </p>
      )}
    </div>
  );
}
