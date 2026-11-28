'use client';
/**
 * R3f: funnel events (visit, demo_view, claim_start), privacy-friendly: no cookie and no identifier in the browser,
 * at most once per tab session per event, nothing sent when Do Not Track or Global Privacy Control is on. The API
 * counts unique people per day from a salted hash that changes daily.
 */
export type FunnelEvent = 'visit' | 'demo_view' | 'claim_start' | 'signin_shown' | 'code_requested' | 'signin_done';

/** What counts as a person being there: crawlers that render pages load them but never tap, type or scroll. */
export const HUMAN_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'] as const;

type Gtag = (...args: unknown[]) => void;

export function optedOut(nav: { doNotTrack?: string | null; globalPrivacyControl?: boolean } = typeof navigator === 'undefined' ? {} : (navigator as never)): boolean {
  return nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
}

export function track(event: FunnelEvent) {
  if (typeof window === 'undefined' || optedOut()) return;
  try {
    const k = `fm-ev-${event}`;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, '1');
  } catch {
    /* storage blocked: still count, the API dedupes per day */
  }
  // Google Analytics gets the same step (not 'visit': GA counts its own page views), but only when the visitor allowed
  // analytics: gtag exists only after consent.
  try {
    if (event !== 'visit') (window as unknown as { gtag?: Gtag }).gtag?.('event', event);
  } catch {
    /* ignore */
  }
  void fetch('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: event }), keepalive: true, credentials: 'omit' }).catch(() => undefined);
}

/**
 * Counts `event` only after the first sign of a person (tap, click, key, scroll or wheel). On 26 Nov 2026 the events
 * sent on page load came from Googlebot, Bingbot, Meta's crawler and a headless-Chrome farm, plus one real browser,
 * so a visit counted on load measured crawlers. Returns a cleanup function.
 */
export function trackWhenHuman(event: FunnelEvent, win: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    cleanup();
    track(event);
  };
  function cleanup() {
    for (const e of HUMAN_EVENTS) win.removeEventListener(e, go);
  }
  for (const e of HUMAN_EVENTS) win.addEventListener(e, go, { passive: true, once: true });
  return cleanup;
}
