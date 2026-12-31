import { describe, expect, it } from 'vitest';
import { describeActivity, FRESH_MS, freshActivity } from '../../src/components/world/live-ticker';
import { t } from '../../src/lib/i18n';
import type { Activity } from '../../src/lib/types';

/** GL3d: the Live panel never shows week-old activity as "live". */
describe('fresh activity', () => {
  it('keeps the last 7 days and drops older items', () => {
    const now = Date.parse('2026-11-16T12:00:00Z');
    const at = (msAgo: number) => ({ createdAt: new Date(now - msAgo).toISOString() });
    expect(freshActivity([at(60_000), at(FRESH_MS - 1), at(FRESH_MS + 1), at(12 * 86_400_000)], now)).toHaveLength(2);
    expect(freshActivity([], now)).toEqual([]);
  });
});

describe('one square is "1 cell"', () => {
  it('in the Live panel and the claim box', () => {
    const claimed = (cells: number) => describeActivity({ kind: 'plot_claimed', actor: { displayName: 'Ada' }, payload: { title: 'Home', cells } } as unknown as Activity);
    expect(claimed(1)).toBe('Ada claimed Home (1 cell)');
    expect(claimed(2)).toBe('Ada claimed Home (2 cells)');
    expect(t('claim.cell', { count: 1 })).toBe('1 cell');
  });
});
