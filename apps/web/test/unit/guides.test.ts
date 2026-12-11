import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { GUIDES, GUIDES_PATHS, guidesIndexable } from '@/lib/guides';
import { STATIC_PAGES } from '@/lib/sitemaps/feed';
import { llmsTxt } from '@/lib/llms';

describe('/guides index (site fixes 11 Dec 2026, fix 3)', () => {
  it('stays noindex and out of the sitemap and llms.txt until a guide is published', () => {
    expect(GUIDES).toHaveLength(0);
    expect(guidesIndexable()).toBe(false);
    expect(GUIDES_PATHS).toEqual([]);
    expect(STATIC_PAGES).not.toContain('/guides');
    expect(llmsTxt()).not.toContain('/guides');
  });
  it('becomes indexable once a guide exists', () => {
    expect(guidesIndexable([{ slug: 'x', title: 'X', date: '2026-12-11', summary: 'x' }])).toBe(true);
  });
});
