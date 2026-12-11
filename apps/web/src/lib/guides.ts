/**
 * Site fixes 11 Dec 2026 (fix 3): the /guides index. Short, dated guides for local businesses. A guide is added here
 * only once it is approved for publishing. While the list is empty the index answers 200 with "noindex, follow" and
 * stays out of the sitemap, llms.txt and the navigation (no empty indexable page).
 */
export interface Guide {
  slug: string;
  title: string;
  /** Publication date, YYYY-MM-DD. */
  date: string;
  summary: string;
}

export const GUIDES: Guide[] = [];

/** The index is indexable (and listed in the sitemap) only once at least one guide is published. */
export const guidesIndexable = (guides: Guide[] = GUIDES) => guides.length > 0;
export const GUIDES_PATHS = guidesIndexable() ? ['/guides', ...GUIDES.map((g) => `/guides/${g.slug}`)] : [];
