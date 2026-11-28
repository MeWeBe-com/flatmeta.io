import { describe, expect, it, vi } from 'vitest';
import { HUMAN_EVENTS, optedOut, trackWhenHuman } from '@/lib/funnel';

describe('R3f funnel events honour privacy signals', () => {
  it('opts out on Do Not Track or Global Privacy Control', () => {
    expect(optedOut({ doNotTrack: '1' })).toBe(true);
    expect(optedOut({ globalPrivacyControl: true })).toBe(true);
    expect(optedOut({ doNotTrack: null, globalPrivacyControl: false })).toBe(false);
    expect(optedOut({})).toBe(false);
  });
});

describe('the visit beacon waits for a person', () => {
  it('sends nothing on load, one event after the first tap or scroll, and nothing after cleanup', () => {
    const listeners = new Map<string, () => void>();
    const win = {
      addEventListener: (e: string, fn: () => void) => listeners.set(e, fn),
      removeEventListener: (e: string) => listeners.delete(e),
    } as unknown as Window;
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {}); // unit tests run in node: track() needs a window; sessionStorage is absent, which it tolerates
    try {
      trackWhenHuman('visit', win);
      expect(fetchMock).not.toHaveBeenCalled();
      expect([...listeners.keys()].sort()).toEqual([...HUMAN_EVENTS].sort());
      listeners.get('scroll')!();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(listeners.size).toBe(0);
      const stop = trackWhenHuman('demo_view', win);
      stop();
      expect(listeners.size).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
