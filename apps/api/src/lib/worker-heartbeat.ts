import { key, redis } from './redis.js';

/**
 * 4 Dec 2026 (QA: the worker restarted ~201 times, ~292 MB idle). The worker records each start and a heartbeat in
 * Redis; /v1/health (and so /readyz) shows its uptime, memory and starts in the last 24 h, so a crash loop or a
 * memory climb is visible from outside without server access. Deploy reloads count as starts too (one per deploy).
 */
const STARTS = () => key('worker', 'starts');
const BEAT = () => key('worker', 'beat');
const DAY_MS = 86_400_000;
export const BEAT_EVERY_MS = 60_000;

const mb = (n: number) => Math.round(n / 1_048_576);

export async function recordWorkerStart(now = Date.now()) {
  await redis.multi().zadd(STARTS(), now, `${now}-${Math.random().toString(36).slice(2, 8)}`).zremrangebyscore(STARTS(), 0, now - DAY_MS).expire(STARTS(), 2 * 86_400).exec();
}

export async function workerBeat(startedAt: number, now = Date.now()) {
  const m = process.memoryUsage();
  await redis.set(BEAT(), JSON.stringify({ startedAt, at: now, rssMb: mb(m.rss), heapMb: mb(m.heapUsed) }), 'EX', Math.ceil((3 * BEAT_EVERY_MS) / 1000));
}

export type WorkerStatus = { ok: boolean; uptimeSeconds?: number; rssMb?: number; heapMb?: number; startsLast24h: number };

export async function workerStatus(now = Date.now()): Promise<WorkerStatus> {
  const [raw, starts] = await Promise.all([redis.get(BEAT()), redis.zcount(STARTS(), now - DAY_MS, '+inf')]);
  if (!raw) return { ok: false, startsLast24h: starts };
  const b = JSON.parse(raw) as { startedAt: number; at: number; rssMb: number; heapMb: number };
  return { ok: now - b.at < 3 * BEAT_EVERY_MS, uptimeSeconds: Math.round((now - b.startedAt) / 1000), rssMb: b.rssMb, heapMb: b.heapMb, startsLast24h: starts };
}
