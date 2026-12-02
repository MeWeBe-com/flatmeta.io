import { isOwnHost } from './config';
/**
 * G11: remembers a friend's invite code from flatmeta.io/?ref=CODE on this device for 30 days, so it can be sent
 * with the sign-up. Nothing is sent anywhere until the person signs up.
 */
const KEY = 'fm-ref';
const DAYS = 30;

export function captureReferral(search: string) {
  try {
    const code = new URLSearchParams(search).get('ref')?.trim().toLowerCase();
    if (code && /^[a-z0-9]{8}$/.test(code)) localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }));
  } catch {
    /* private mode */
  }
}

export function storedReferral(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { code, at } = JSON.parse(raw) as { code: string; at: number };
    if (Date.now() - at > DAYS * 86400_000 || !/^[a-z0-9]{8}$/.test(code)) return null;
    return code;
  } catch {
    return null;
  }
}

export function clearReferral() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Sign-up source: the first page of this visit and what sent the person there (?from=, utm_source, or the outside
 * site in document.referrer). Kept in sessionStorage for this tab only, never a cookie, and sent once with the
 * sign-up so the account records which page converts. Paths only: no query string is ever stored.
 */
const LANDING_KEY = 'fm-landing';

function sourceTag(search: string, referrer: string): string | null {
  const q = new URLSearchParams(search);
  const tagged = q.get('from') ?? q.get('utm_source');
  const clean = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9._:-]/g, '').slice(0, 60) || null;
  if (tagged) return clean(tagged);
  try {
    const host = referrer ? new URL(referrer).hostname.replace(/^www\./, '') : '';
    if (host && !isOwnHost(host)) return clean(`ref:${host}`);
  } catch {
    /* not a URL */
  }
  return null;
}

export function captureLanding(pathname: string, search: string, referrer: string) {
  try {
    if (sessionStorage.getItem(LANDING_KEY)) return; // first page of the visit only
    sessionStorage.setItem(LANDING_KEY, JSON.stringify({ path: pathname.slice(0, 200), src: sourceTag(search, referrer) }));
  } catch {
    /* private mode */
  }
}

/** What to send with a sign-up: the page it happens on, plus this visit's first page and source when known. */
export function signupSource(): { signupFrom: string; landingPath?: string; landingSource?: string } {
  const out: { signupFrom: string; landingPath?: string; landingSource?: string } = { signupFrom: location.pathname.slice(0, 200) };
  try {
    const raw = sessionStorage.getItem(LANDING_KEY);
    if (raw) {
      const { path, src } = JSON.parse(raw) as { path?: string; src?: string | null };
      if (path) out.landingPath = path;
      if (src) out.landingSource = src;
    }
  } catch {
    /* ignore */
  }
  return out;
}
