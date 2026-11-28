'use client';
import { useEffect } from 'react';
import { trackWhenHuman, type FunnelEvent } from '@/lib/funnel';

/**
 * R3f: counts one funnel event per tab session (the layout uses it for visits, /demo for demo views), sent after the
 * visitor's first tap, click, key or scroll so that crawlers which render the page are not counted as people.
 */
export function FunnelBeacon({ event = 'visit' }: { event?: FunnelEvent }) {
  useEffect(() => trackWhenHuman(event), [event]);
  return null;
}
