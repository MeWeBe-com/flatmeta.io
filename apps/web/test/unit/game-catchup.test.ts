import { describe, expect, it } from 'vitest';
import { rewardsSince } from '../../src/lib/game-catchup';

/** 29 Dec audit: land bought through checkout shows the XP and badges it earned, like a free claim. */
describe('rewardsSince', () => {
  const since = Date.parse('2026-12-29T10:00:00Z');
  const at = (min: number) => new Date(since + min * 60_000).toISOString();
  const badge = (key: string, unlockedAt: string | null) => ({ key, name: key, rarity: 'common', icon: 'flag', xp: 50, unlocked: !!unlockedAt, unlockedAt });
  it('waits for the claim XP (the webhook may lag), then adds up XP and new badges since checkout', () => {
    expect(rewardsSince({ level: 2, recentXp: [{ kind: 'edit_plot', amount: 5, createdAt: at(1) }] }, since)).toBeNull();
    const g = rewardsSince(
      {
        level: 3,
        recentXp: [
          { kind: 'claim_plot', amount: 100, createdAt: at(2) },
          { kind: 'achievement', amount: 50, createdAt: at(2) }, // counted through the badge itself
          { kind: 'like', amount: 2, createdAt: at(-30) }, // before checkout
        ],
        achievements: [badge('first-flag', at(2)), badge('designer', at(-60)), badge('baron', null)],
      },
      since,
    );
    expect(g).toEqual({ xp: 150, level: 3, levelUp: null, achievements: [{ key: 'first-flag', name: 'first-flag', rarity: 'common', icon: 'flag', xp: 50 }], questsCompleted: [] });
  });
});
