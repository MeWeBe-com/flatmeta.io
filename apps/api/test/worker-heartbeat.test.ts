import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/client.js';
import { closeRedis, key, redis } from '../src/lib/redis.js';
import { BEAT_EVERY_MS, recordWorkerStart, workerBeat, workerStatus } from '../src/lib/worker-heartbeat.js';
import type { App } from '../src/app.js';
import { getApp } from './helpers.js';

/** 4 Dec 2026 (QA: ~201 worker restarts): the worker's starts and heartbeat are visible in /v1/health. */
let app: App;
beforeAll(async () => {
  app = await getApp();
  await redis.del(key('worker', 'starts'), key('worker', 'beat'));
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await closeRedis();
});

describe('worker heartbeat', () => {
  it('no heartbeat: not ok, zero starts; the API itself stays ready', async () => {
    expect(await workerStatus()).toEqual({ ok: false, startsLast24h: 0 });
    const res = await app.inject({ url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().worker).toEqual({ ok: false, startsLast24h: 0 });
  });

  it('counts starts in the last 24 h only, and reports uptime and memory from the beat', async () => {
    const now = Date.now();
    await recordWorkerStart(now - 2 * 86_400_000); // two days ago: dropped
    await recordWorkerStart(now - 3_600_000);
    await recordWorkerStart(now - 60_000);
    await workerBeat(now - 60_000, now);
    const s = await workerStatus(now);
    expect(s).toMatchObject({ ok: true, uptimeSeconds: 60, startsLast24h: 2 });
    expect(s.rssMb).toBeGreaterThan(0);
    const res = await app.inject({ url: '/v1/health' });
    expect(res.json().worker).toMatchObject({ ok: true, startsLast24h: 2 });
  });

  it('a beat older than three intervals reads as down', async () => {
    const now = Date.now();
    await workerBeat(now - 10 * BEAT_EVERY_MS, now - 4 * BEAT_EVERY_MS);
    expect((await workerStatus(now)).ok).toBe(false);
  });
});
