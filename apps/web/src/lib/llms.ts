import { CONTACT_EMAIL, FLATMETA_SOCIAL, SITE_URL } from '@/lib/config';
import { COMPANY_LEGAL_NAME } from '@/lib/seo';
import { COMPARE_PAGES, FOR_PAGES } from '@/lib/landing';

/**
 * llms.txt (G14, https://llmstxt.org): what FlatMeta is, in plain words, and where an AI assistant or agent finds
 * citable facts, the API and the MCP server. Kept accurate by the app itself (no separate automation).
 */
export function llmsTxt(): string {
  const s = SITE_URL;
  return `# FlatMeta

> FlatMeta is a shared world map where people, businesses and brands own land. Every plot is a rectangle of real-world grid cells with its own mini-page: a cover, a description, links, a gallery, a guestbook and optional custom HTML. Explorers walk the map as avatars, chat with people nearby, visit plots and claim their own. The first square is free; after that, land is $1 a square.

Key facts:
- Land: the map is divided into cells of about 120–190 m; plots are rectangles of cells. Land is $1 a square everywhere, and each person’s first square is free.
- Plots have stable public URLs: ${s}/p/<slug>. People have links like ${s}/@<handle>.
- Companies: land is reserved for many companies next to their public headquarters. Each such plot says "Reserved for <Company>, not affiliated with FlatMeta" until the company claims it (verified by work email or DNS). Company facts come from Wikidata (CC0).
- Plans: Free; Plus, Business and Brand subscriptions; one-time land, boosts and design packs. Current prices: ${s}/pricing. Verified staff can claim their company's reserved plot; the current claim price is on the pricing page.
- Operator: ${COMPANY_LEGAL_NAME} (company no. 13864849, registered in England and Wales), 167-169 Great Portland Street, London W1W 5PF. Contact: ${CONTACT_EMAIL}. FlatMeta is not a VR, NFT or blockchain product.
- Social: ${FLATMETA_SOCIAL.map((x) => x.url).join(' and ')}

## Pages
- [Home: the live world map](${s}/)
- [Facts about FlatMeta](${s}/about/facts): short, citable facts and numbers
- [Explore plots](${s}/explore)
- [Companies on FlatMeta](${s}/brands): reserved company land, by country
- [Pricing](${s}/pricing)
- [For business](${s}/business)
- [30-second demo](${s}/demo): a sample business page and the structured data an AI assistant reads from it
${FOR_PAGES.map((p) => `- [${p.chip}](${s}/for/${p.slug}): ${p.description}`).join('\n')}

## Comparisons
${COMPARE_PAGES.map((c) => `- [FlatMeta vs ${c.other}](${s}/compare/${c.slug}): ${c.verdict}`).join('\n')}

## For developers and agents
- [REST API (OpenAPI)](${s}/api/openapi.json) · [API docs](${s}/api/docs)
- [MCP server](${s}/api/mcp) (streamable HTTP; server card at ${s}/.well-known/mcp.json): read tools ask_flatmeta, search_plots, find_nearby, suggest_plots, get_plot, check_availability, list_companies, list_open_houses, list_countries, get_country, get_region, get_leaderboard; account tools list_my_plots, update_plot, claim_plot. Read tools need no key; claiming and editing need an API key from ${s}/dashboard/developers.
- [Ask FlatMeta](${s}/api/v1/ask?q=cafes%20in%20Lisbon): a short answer with matching places, as JSON.
- Agents never pay on someone's behalf: paid land returns a checkout link for the human.

## Optional
- [Full list for AI: countries, companies and popular places](${s}/llms-full.txt)
- [Sitemap](${s}/sitemap.xml)
- [Terms](${s}/legal/terms) · [Privacy](${s}/legal/privacy)
`;
}

export const textResponse = (body: string) =>
  new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
