'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Info } from 'lucide-react';
import { MAP_ATTRIBUTION, MEWEBE_NETWORK_BADGE_URL } from '@/lib/config';

/**
 * The map data credits (OpenStreetMap, the tile provider) behind an ⓘ button in the bottom control bar (M4). MapLibre's
 * own attribution box sat on top of Claim land on phones; this one is part of the bar and opens on demand. It also
 * carries the UK trading disclosure, since the full-screen map page has no footer (0023).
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
      {/* 0023: the map page has no site footer, so the UK trading disclosure (Companies (Trading Disclosures) Regulations
          2008) sits with the map credits. Rendered on the server and shown on demand, so it is in the page's HTML. */}
      <div id={id} role="note" hidden={!open} className="absolute bottom-0 right-full mr-2 w-max max-w-[min(18rem,calc(100vw-5rem))] surface px-3 py-2 text-xs shadow-xl space-y-2">
        <p>{MAP_ATTRIBUTION}</p>
        <p className="muted" data-testid="uk-trading-disclosure">
          FlatMeta is run by MeWeBe Limited · Company No. 13864849 · Registered in England &amp; Wales · 167-169 Great Portland
          Street, Fifth Floor, London W1W 5PF · <Link className="underline" href="/legal/terms" prefetch={false}>Terms</Link> ·{' '}
          <Link className="underline" href="/legal/privacy" prefetch={false}>Privacy</Link>
        </p>
      </div>
    </div>
  );
}
