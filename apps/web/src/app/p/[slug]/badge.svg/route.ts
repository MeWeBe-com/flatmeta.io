import { serverApi } from '@/lib/server-api';
import type { Plot } from '@/lib/types';

/**
 * "Find us on FlatMeta": a small badge a plot owner can put on their own website, linking back to the plot page
 * (the snippet is on the plot page, for its owner: components/plot/embed-badge.tsx). Public plots only: the plot is
 * read without the visitor's session, so a draft or hidden plot (and an unknown or removed slug) answers 404.
 * It is an image, not a page: kept out of search results, and served so any other site may show it in an <img>.
 */
const W = 180;
const H = 40;
const MAX_NAME = 24;

const SLUG = /^[a-z0-9-]{1,80}$/;

/** XML-escapes text, and drops characters XML 1.0 does not allow (control characters, lone surrogates). */
function xml(text: string): string {
  return text
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Shortens a name to fit the badge, counting characters (not UTF-16 units) so emoji are never cut in half. */
function fit(name: string): string {
  const chars = [...name.replace(/\s+/g, ' ').trim()];
  return chars.length > MAX_NAME ? `${chars.slice(0, MAX_NAME - 1).join('').trimEnd()}…` : chars.join('');
}

function badge(name: string): string {
  const label = fit(name);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Find us on FlatMeta: ${xml(label)}">
<title>Find us on FlatMeta: ${xml(label)}</title>
<rect width="${W}" height="${H}" rx="8" fill="#0B1020"/>
<rect x="8" y="8" width="24" height="24" rx="6" fill="#2DE2C4"/>
<path d="M14 14h12v3h-8.5v2.5H24v3h-6.5V27H14z" fill="#0B1020"/>
<text x="40" y="17" font-family="system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif" font-size="11" font-weight="700" fill="#FFFFFF">Find us on FlatMeta</text>
<text x="40" y="31" font-family="system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif" font-size="10" fill="#2DE2C4">${xml(label)}</text>
</svg>`;
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=300' } });

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!SLUG.test(slug)) return notFound();
  // auth: false = the public view (never an owner's draft); a removed plot (410) or an API error also ends in 404.
  const data = await serverApi<{ plot: Plot }>(`/plots/${encodeURIComponent(slug)}`, { auth: false, revalidate: 300 }).catch(() => null);
  if (!data?.plot) return notFound();
  return new Response(badge(data.plot.title), {
    status: 200,
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      // Shown in <img> tags on other sites (and on sites that require CORP for embedded resources).
      'cross-origin-resource-policy': 'cross-origin',
      // Opened directly, the SVG may not run scripts or load anything.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  });
}
