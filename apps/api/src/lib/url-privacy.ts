/**
 * 10 Dec 2026 (Aku, privacy): an email address in a URL or query string ends up in nginx and Cloudflare logs.
 * Addresses travel in request bodies (POST) or as signed tokens, never in a URL. app.ts checks every request: in
 * tests a URL with an address fails the request (500 email_in_url), so a new route or link that puts one there
 * fails CI; in production the path (never the value) is logged as a warning.
 */
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i;

export function urlHasEmail(url: string): boolean {
  let s = url;
  for (let i = 0; i < 2; i++) {
    try {
      s = decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      break;
    }
  }
  return EMAIL.test(s) || EMAIL.test(url);
}

/** The URL path without its query string, for logging that an address was seen (never the address itself). */
export const pathOnly = (url: string) => url.split('?')[0]!.replace(/[^/]*@[^/]*/g, '[redacted]');
