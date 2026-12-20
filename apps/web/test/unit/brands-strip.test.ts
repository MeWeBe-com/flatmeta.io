import { describe, expect, it } from 'vitest';
import { brandsStrip, isTemplatePlot } from '@/lib/brands-strip';
import type { Plot } from '@/lib/types';

const built = (slug: string) => ({ id: slug, slug, kind: 'showcase', tagline: 'A hand-written line', showcase: { source: null } }) as unknown as Plot;
const reserved = (slug: string) => ({ id: slug, slug, kind: 'showcase', tagline: `Reserved for ${slug}, not affiliated with FlatMeta`, showcase: { source: 'wikidata' } }) as unknown as Plot;

describe('/business brands strip (site fixes 20 Dec 2026, fix 3)', () => {
  it('tells reserved template plots from hand-written showcase plots', () => {
    expect(isTemplatePlot(reserved('prada'))).toBe(true);
    expect(isTemplatePlot({ ...built('x'), tagline: 'Reserved for X, not affiliated with FlatMeta' })).toBe(true);
    expect(isTemplatePlot(built('tesla'))).toBe(false);
  });
  it('shows up to eight hand-written plots and no reserved ones when at least four exist', () => {
    const plots = [built('a'), reserved('r1'), built('b'), reserved('r2'), built('c'), built('d'), built('e'), built('f'), built('g'), built('h'), built('i')];
    const s = brandsStrip(plots);
    expect(s.reservedBadge).toBe(false);
    expect(s.plots.map((p) => p.slug)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });
  it('fills with reserved plots, badged "Reserved", when fewer than four are hand-written', () => {
    const s = brandsStrip([reserved('r1'), built('a'), reserved('r2'), built('b')]);
    expect(s.reservedBadge).toBe(true);
    expect(s.plots.map((p) => p.slug)).toEqual(['a', 'b', 'r1', 'r2']);
  });
});
