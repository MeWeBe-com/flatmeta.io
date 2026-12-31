import { describe, expect, it } from 'vitest';
import { dropRepeats, type Place } from '../src/ai/search.js';

/** 31 Dec 2026: searching "Manchester" listed it three times, with nothing to tell them apart. */
describe('places in search', () => {
  it('a town known twice is listed once; a town of the same name elsewhere stays', () => {
    const at = (label: string, lat: number, lng: number, countryCode: string): Place => ({ name: 'Manchester', label, lat, lng, countryCode, type: 'city' });
    const found = dropRepeats([
      at('Manchester', 53.4808, -2.2426, 'GB'),
      at('Manchester, England, United Kingdom', 53.4424618, -2.2324547, 'GB'),
      at('Manchester, England, United Kingdom', 53.4794892, -2.2451148, 'GB'),
      at('Manchester, New Hampshire, United States', 42.9956, -71.4548, 'US'),
    ]);
    expect(found.map((p) => p.label)).toEqual(['Manchester', 'Manchester, New Hampshire, United States']);
  });
});
