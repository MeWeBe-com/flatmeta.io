/** UTC day key YYYY-MM-DD. */
export const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

/** ISO week key YYYY-Www (UTC). */
export function weekKey(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** The streak as of today: a missed day (last check-in before yesterday) means it is broken, shown as 0 until the
 * next check-in starts a new one at 1 (Y3.0: the stored number only changes on a check-in). */
export const liveStreak = (streak: number, lastCheckin: string | null, today = dayKey()) =>
  lastCheckin && (lastCheckin === today || lastCheckin === addDays(today, -1)) ? streak : 0;

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return dayKey(d);
}
