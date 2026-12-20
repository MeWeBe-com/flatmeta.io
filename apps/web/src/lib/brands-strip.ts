import type { Plot } from '@/lib/types';

/**
 * Site fixes 20 Dec 2026 (fix 3): the brands strip shows built examples, not reserved template plots. A plot is a
 * template when the daily company-land job made it from Wikidata (or it still reads "Reserved for …"). Up to eight
 * hand-written showcase plots; if fewer than four exist, reserved plots fill the strip, badged "Reserved".
 */
export function isTemplatePlot(p: Partial<Pick<Plot, 'showcase' | 'tagline'>>): boolean {
  return p.showcase?.source === 'wikidata' || /^Reserved for /.test(p.tagline ?? '');
}

export function brandsStrip(plots: Plot[], size = 8, min = 4): { plots: Plot[]; reservedBadge: boolean } {
  const built = plots.filter((p) => !isTemplatePlot(p));
  if (built.length >= min) return { plots: built.slice(0, size), reservedBadge: false };
  return { plots: [...built, ...plots.filter(isTemplatePlot)].slice(0, size), reservedBadge: true };
}
