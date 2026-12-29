import type { GameResult } from './types';

interface ProgressLike {
  level: number;
  recentXp?: { kind: string; amount: number; createdAt: string }[];
  achievements?: { key: string; name: string; rarity: string; icon: string; xp: number; unlocked: boolean; unlockedAt: string | null }[];
}

/**
 * 29 Dec audit: land bought through checkout is granted by the payment webhook, so its XP and badges never came back to
 * the page that celebrates them (only a notification). This turns what was earned since `sinceMs` into the same
 * GameResult the free claim returns, so the plot page shows the same toasts. Null until the claim XP is there.
 */
export function rewardsSince(p: ProgressLike, sinceMs: number): GameResult | null {
  const recent = (p.recentXp ?? []).filter((x) => Date.parse(x.createdAt) >= sinceMs && x.kind !== 'achievement');
  if (!recent.some((x) => x.kind === 'claim_plot')) return null;
  const achievements = (p.achievements ?? []).filter((a) => a.unlocked && a.unlockedAt && Date.parse(a.unlockedAt) >= sinceMs).map(({ key, name, rarity, icon, xp }) => ({ key, name, rarity, icon, xp }));
  const xp = recent.reduce((n, x) => n + x.amount, 0) + achievements.reduce((n, a) => n + a.xp, 0);
  return { xp, level: p.level, levelUp: null, achievements, questsCompleted: [] };
}
