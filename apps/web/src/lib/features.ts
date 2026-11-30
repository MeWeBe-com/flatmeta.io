'use client';
import { useEffect, useState } from 'react';
import { GOOGLE_AUTH } from './config';

/**
 * Runtime feature switches from the API (/api/v1/features), read once per page load. The sign-in box shows
 * "Continue with Google" from `googleAuth`, which is true exactly when the API has Google sign-in configured
 * (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the API's .env), so changing those keys needs no web rebuild.
 * NEXT_PUBLIC_GOOGLE_AUTH (built in) is only the first guess until the answer arrives.
 */
export interface Features {
  googleAuth: boolean;
}

let cached: Features | null = null;
let pending: Promise<Features | null> | null = null;

export function loadFeatures(): Promise<Features | null> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetch('/api/v1/features', { credentials: 'omit' })
    .then((r) => (r.ok ? (r.json() as Promise<Partial<Features>>) : null))
    .then((f) => (f ? (cached = { googleAuth: f.googleAuth === true }) : null))
    .catch(() => null)
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Whether to offer Google sign-in: the API's answer once known, the build-time hint before that (or if it fails). */
export function useGoogleAuth(): boolean {
  const [on, setOn] = useState(cached ? cached.googleAuth : GOOGLE_AUTH);
  useEffect(() => {
    let live = true;
    void loadFeatures().then((f) => live && f && setOn(f.googleAuth));
    return () => {
      live = false;
    };
  }, []);
  return on;
}
