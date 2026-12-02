import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, originsOf } from './lib/csp';
import { isOwnHost } from './lib/config';

// Origins the browser talks to besides our own (tiles, glyphs, a custom style, analytics, a separate WS host).
const CONNECT = originsOf([
  process.env.NEXT_PUBLIC_MAP_TILES_URL || 'https://tiles.openfreemap.org/planet',
  process.env.NEXT_PUBLIC_MAP_GLYPHS_URL || 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  process.env.NEXT_PUBLIC_MAP_STYLE_URL,
  process.env.NEXT_PUBLIC_WS_URL,
  // M9: the live socket's own origin (wss://www.flatmeta.io). 'self' covers it in current browsers, but older Safari
  // doesn't match ws:/wss: against 'self'.
  process.env.NEXT_PUBLIC_APP_URL?.replace(/^http/, 'ws'),
  process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN ? 'https://plausible.io' : undefined,
]);
// GA4 (only when NEXT_PUBLIC_GA_ID is set; the script itself loads only after consent, see cookie-notice.tsx). The
// gtag loader is trusted through 'strict-dynamic'; its beacons need these connect origins.
if (/^G-[A-Z0-9]{4,20}$/.test((process.env.NEXT_PUBLIC_GA_ID ?? '').trim())) {
  CONNECT.push('https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com');
}
const FRAMES = originsOf([
  process.env.NEXT_PUBLIC_USERCONTENT_URL,
  'https://www.youtube-nocookie.com',
  'https://www.youtube.com',
  'https://player.vimeo.com',
  'https://open.spotify.com',
]);
const DEV = process.env.NODE_ENV === 'development';

/**
 * S2: a removed plot (released, rejected, taken down) answers 410 Gone, so search engines drop it quickly. Next.js
 * pages can only 404, so the proxy asks the API (cached for 30 s per slug) before the page renders.
 */
const API = (process.env.API_INTERNAL_URL || 'http://127.0.0.1:3201').replace(/\/$/, '');
type PlotState = 'gone' | 'missing' | 'present' | 'unknown';
const stateCache = new Map<string, { state: PlotState; at: number }>();
async function plotState(slug: string): Promise<PlotState> {
  const hit = stateCache.get(slug);
  if (hit && Date.now() - hit.at < 30_000) return hit.state;
  try {
    const r = await fetch(`${API}/v1/plots/${encodeURIComponent(slug)}/state`, { signal: AbortSignal.timeout(1500), cache: 'no-store' });
    const s = r.ok ? ((await r.json()) as { state?: string }).state : undefined;
    const state: PlotState = s === 'gone' || s === 'missing' || s === 'present' ? s : 'unknown';
    if (stateCache.size > 5000) stateCache.clear();
    stateCache.set(slug, { state, at: Date.now() });
    return state;
  } catch {
    return 'unknown'; // the page itself decides (404 or the plot)
  }
}
/** S6: no route answers this path, so Next renders the site's 404 page, fully on the server, with a 404 status. */
const NOT_FOUND_PATH = '/_fm/not-found';
const GONE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>This plot was removed · FlatMeta</title></head><body style="font:16px system-ui;background:#0b1020;color:#e8ecf8;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;text-align:center"><main><h1>This plot was removed</h1><p>The land is no longer on FlatMeta.</p><p><a style="color:#2de2c4" href="/">Back to the map</a> · <a style="color:#2de2c4" href="/explore">Explore places</a></p></main></body></html>`;

/**
 * 1 Dec 2026: http://www.flatmeta.io/ answered 200 over plain http (Cloudflare passes http through to the origin's
 * port 80). Cloudflare tells us the visitor's own scheme in CF-Visitor, so only a real visitor on http is redirected;
 * local and health requests (no CF-Visitor) are untouched. Absolute https target on the canonical host, 301 for
 * GET/HEAD and 308 for everything else so a POST stays a POST.
 */
const CANONICAL_ORIGIN = (() => {
  try {
    const u = new URL(process.env.NEXT_PUBLIC_APP_URL || '');
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
})();
function httpsRedirect(request: NextRequest): NextResponse | null {
  const visitor = request.headers.get('cf-visitor');
  if (!visitor || !/"scheme"\s*:\s*"http"/.test(visitor)) return null;
  const host = (request.headers.get('host') ?? '').toLowerCase().split(':')[0] ?? '';
  // Same host over https; fall back to the configured https origin only when the Host header is not one of ours.
  const origin = isOwnHost(host) ? `https://${host}` : CANONICAL_ORIGIN;
  if (!origin) return null;
  const status = request.method === 'GET' || request.method === 'HEAD' ? 301 : 308;
  return NextResponse.redirect(`${origin}${request.nextUrl.pathname}${request.nextUrl.search}`, status);
}

const PRIVATE_PAGE = /^\/(login|dashboard|admin|checkout|claim|pay)(\/|$)/;

/** A nonce-based CSP on every page (G2). Next.js reads the nonce from the request's CSP header and applies it to its scripts. */
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const toHttps = httpsRedirect(request);
  if (toHttps) return toHttps;
  const m = /^\/p\/([a-z0-9-]{1,80})$/.exec(pathname);
  const state = m ? await plotState(m[1]!) : 'unknown';
  if (state === 'gone') {
    return new NextResponse(GONE_HTML, { status: 410, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=300' } });
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  // Upgrade sub-requests only on a page served over https (nginx sets X-Forwarded-Proto); see lib/csp.ts.
  const https = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https' || request.nextUrl.protocol === 'https:';
  const csp = buildCsp({ nonce, dev: DEV, connect: CONNECT, frames: FRAMES, https });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  // S6: a plot that never existed gets the full 404 page from the server (a page that calls notFound() mid-render
  // only sends a shell; the 404 page fills in in the browser).
  const response =
    state === 'missing'
      ? NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url), { request: { headers: requestHeaders } })
      : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  // S6: sign-in, account, admin, checkout and claim pages are never indexed (robots.txt also keeps crawlers out).
  if (PRIVATE_PAGE.test(pathname)) response.headers.set('x-robots-tag', 'noindex, nofollow');
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not the API (proxied), static chunks, media, icons or prefetches.
      // QA3: /insights/<file>.html are articles with their own CSP (app/insights/[file]/route.ts), not app pages.
      // The plot badge (/p/<slug>/badge.svg) is an image embedded on other sites, with its own headers.
      source: '/((?!api/|_next/static|_next/image|media/|icons/|favicon|sw.js|manifest.webmanifest|robots.txt|sitemap|insights/[^/]+html|p/[^/]+/badge\\.svg).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
