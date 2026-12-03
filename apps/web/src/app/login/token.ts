'use client';

import { useEffect, useState } from 'react';

/**
 * Reads ?token= once and removes it from the address bar at once, so it isn't kept in history, shared by copying the
 * URL, or sent anywhere as part of the page address. The link in the email is the only copy.
 */
export function useOneTimeToken(): { token: string | null; ready: boolean } {
  const [state, setState] = useState<{ token: string | null; ready: boolean }>({ token: null, ready: false });
  useEffect(() => {
    const url = new URL(window.location.href);
    const token = url.searchParams.get('token');
    if (token) {
      url.searchParams.delete('token');
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    }
    setState({ token: token && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : null, ready: true });
  }, []);
  return state;
}
