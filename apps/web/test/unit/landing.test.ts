import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { COMPARE_PAGES, FOR_PAGES, LANDING_PATHS, faqJsonLd } from '@/lib/landing';
import { STATIC_PAGES, newest } from '@/lib/sitemaps/feed';
import { llmsTxt } from '@/lib/llms';
import { softwareAppJsonLd } from '@/lib/seo';

describe('GL7 landing and comparison pages', () => {
  it('have unique slugs, sane titles and descriptions, and an FAQ', () => {
    const all = [...FOR_PAGES, ...COMPARE_PAGES];
    expect(new Set(all.map((p) => p.slug)).size).toBe(all.length);
    for (const p of all) {
      // the layout adds " · FlatMeta" to titles that don't name it: keep the result within 60 characters
      const shown = /flatmeta/i.test(p.title) ? p.title : `${p.title} · FlatMeta`;
      expect(shown.length, p.title).toBeLessThanOrEqual(60);
      expect(p.description.length, p.slug).toBeGreaterThan(70);
      expect(p.description.length, p.slug).toBeLessThanOrEqual(220);
      expect(p.faq.length).toBeGreaterThan(0);
    }
    expect(faqJsonLd(FOR_PAGES[0].faq)).toMatchObject({ '@type': 'FAQPage', mainEntity: [{ '@type': 'Question' }, {}, {}, {}] });
  });
  it('a source link names words that are in the answer (site fixes 9 Dec 2026, 7 Dec fix 3)', () => {
    const lb = FOR_PAGES.find((p) => p.slug === 'local-businesses')!;
    expect(lb.faq.filter((f) => f.q === 'Do I need a website?')).toHaveLength(1);
    for (const f of [...FOR_PAGES, ...COMPARE_PAGES].flatMap((p) => p.faq)) if (f.link) {
      expect(f.a, f.q).toContain(f.link.text);
      expect(f.link.href).toMatch(/^https:\/\//);
    }
  });
  it('the gift page says the plot stays with the giver and the page is public', () => {
    const gift = FOR_PAGES.find((p) => p.slug === 'gifts')!;
    const text = JSON.stringify(gift);
    expect(text).toContain('It stays on your account');
    expect(text).toContain('public page');
    expect(LANDING_PATHS).toContain('/for/gifts');
  });
  it('the wedding venues page (site fixes 20 Dec 2026, fix 4): Business features never called free, linked from local businesses', () => {
    const w = FOR_PAGES.find((p) => p.slug === 'wedding-venues')!;
    expect(w.h1).toBe('A page for your wedding venue, at its real address');
    expect(w.faq).toHaveLength(3);
    expect(w.pointsHeading).toBe('What you get');
    expect(w.section?.h2).toBe('What to write on your page');
    for (const sentence of [w.description, w.intro, ...w.points.map((p) => p.body), w.section!.body, ...w.faq.map((f) => f.a)].join(' ').split(/(?<=[.!?;])\s+/)) {
      if (/\bfree\b/i.test(sentence)) expect(sentence).not.toMatch(/\b(hours|offers?|booking)\b/i);
    }
    expect(LANDING_PATHS).toContain('/for/wedding-venues');
    expect(FOR_PAGES.find((p) => p.slug === 'local-businesses')!.related).toEqual([{ label: 'FlatMeta for wedding venues', href: '/for/wedding-venues' }]);
  });
  it('does not imply llms.txt is how AI finds a business (site fixes 11 Dec 2026, fix 2)', () => {
    const lb = FOR_PAGES.find((p) => p.slug === 'local-businesses')!;
    const ai = lb.points.find((pt) => pt.title === 'Read by AI assistants')!;
    expect(ai.body).toBe('Every page is listed in our sitemaps so search engines can find it, carries schema.org LocalBusiness data, and is also available through our llms.txt and MCP server for AI tools that use them.');
    expect(JSON.stringify(FOR_PAGES)).not.toContain('the way AI agents look up places');
  });
  it('the local-business hero makes no unsourced superlative (site fixes 11 Dec 2026, fix 4)', () => {
    const lb = FOR_PAGES.find((p) => p.slug === 'local-businesses')!;
    expect(lb.intro.startsWith('People now ask AI assistants as well as Google where to eat, shop and book.')).toBe(true);
    expect(lb.intro).not.toContain('than ever');
  });
  it('the Google Business Profile comparison makes no MCP or ranking overclaim (site fixes 12 Dec 2026, fix 3)', () => {
    const gbp = COMPARE_PAGES.find((c) => c.slug === 'google-business-profile')!;
    const text = [gbp.summary, gbp.verdict, ...gbp.faq.map((f) => f.a)].join(' ');
    expect(text).not.toContain('read through our MCP server');
    expect(text).not.toContain('reach in AI assistants outside Google');
    expect(gbp.summary).toContain('with schema.org data that search engines can read and an MCP server for AI tools that use it.');
    expect(gbp.verdict).toContain('a page AI tools can read through our open MCP server.');
    const ranking = gbp.faq.find((f) => f.q === 'Will FlatMeta hurt my Google ranking?')!;
    expect(ranking.a.startsWith("It shouldn't. FlatMeta is a separate site that links to yours, and no one outside Google can promise how Google ranks pages.")).toBe(true);
    for (const f of gbp.faq) expect(f.a).not.toMatch(/^No\./);
    // The FAQPage JSON-LD is built from the same answers.
    const ld = faqJsonLd(gbp.faq) as { mainEntity: { acceptedAnswer: { text: string } }[] };
    expect(ld.mainEntity.map((e) => e.acceptedAnswer.text)).toEqual(gbp.faq.map((f) => f.a));
  });
  it('the Google Business Profile comparison description and table drop "AI assistants" (site fixes 13 Dec 2026, fix 2)', () => {
    const gbp = COMPARE_PAGES.find((c) => c.slug === 'google-business-profile')!;
    expect(gbp.description).toBe(
      'Google Business Profile puts you in Google Search and Maps. FlatMeta adds a page you design on a world map people explore, readable by search engines and AI tools. How they differ and why most businesses use both.',
    );
    const where = gbp.rows.find((r) => r.label === 'Where people see you')!;
    expect(where.flatmeta).toBe('The FlatMeta world map and your page’s own link; AI tools can read it through our API and MCP server');
    const all = JSON.stringify(gbp);
    expect(all).not.toContain('built for AI assistants');
    expect(all).not.toContain('link, AI assistants');
  });
  it('the Earth 2 verdict and llms.txt drop "people and AI find" and "AI packs" (site fixes 16 Dec 2026, fix 4)', () => {
    const e2 = COMPARE_PAGES.find((c) => c.slug === 'earth2')!;
    expect(e2.verdict).toContain('a page on the map for yourself or your business that people can explore and AI tools can read, FlatMeta is built for that.');
    const txt = llmsTxt();
    expect(txt).not.toContain('people and AI find');
    expect(txt).not.toContain('AI packs');
  });
  it('comparisons are fair: every row states both sides', () => {
    for (const c of COMPARE_PAGES) for (const r of c.rows) expect(r.flatmeta && r.other, `${c.slug}: ${r.label}`).toBeTruthy();
  });
  it('are in the sitemap and llms.txt', () => {
    for (const path of LANDING_PATHS) expect(STATIC_PAGES).toContain(path);
    const txt = llmsTxt();
    for (const path of LANDING_PATHS) expect(txt).toContain(path);
    expect(txt).not.toMatch(/\$249|\$29\/month/); // prices live on /pricing, never stale copies
  });
  it('llms.txt names the operator in full and links our social accounts (15 Dec report fix 1c, 5b)', () => {
    const txt = llmsTxt();
    expect(txt).not.toContain('Operator: MeWeBe.');
    expect(txt).toContain('- Operator: MeWeBe Limited (company no. 13864849, registered in England and Wales), 167-169 Great Portland Street, London W1W 5PF. Contact: ');
    expect(txt).toContain('- Social: https://www.facebook.com/flatmeta/ and https://www.instagram.com/flatmeta.io/');
  });
});

describe('GL7 sitemap index lastmod and SoftwareApplication', () => {
  it('newest() picks the latest real date and ignores the epoch', () => {
    expect(newest(['2026-01-01T00:00:00.000Z', '2026-11-15T10:00:00Z', null])).toBe('2026-11-15T10:00:00.000Z');
    expect(newest([new Date(0).toISOString(), undefined])).toBeNull();
    expect(newest([])).toBeNull();
  });
  it('lists one offer per plan from the live price list, and none without it', () => {
    const ld = softwareAppJsonLd([{ key: 'free', name: 'Free', month: 0 }, { key: 'plus', name: 'Plus', month: 500 }]);
    expect(ld.offers).toHaveLength(2);
    expect(ld.offers?.[1]).toMatchObject({ price: '5.00', priceCurrency: 'USD', priceSpecification: { unitCode: 'MON' } });
    expect(softwareAppJsonLd()).not.toHaveProperty('offers');
  });
});
