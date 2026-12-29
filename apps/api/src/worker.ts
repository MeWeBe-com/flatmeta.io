/**
 * Background worker (PM2 app "flatmeta-worker"): scheduled maintenance via BullMQ.
 * Run one instance per environment.
 */
import { createServer } from 'node:http';
import { Queue, Worker } from 'bullmq';
import { config } from './config.js';
import { pool } from './db/client.js';
import { JOBS } from './jobs/maintenance.js';
import { createEmailWorker } from './email/queue.js';
import { logger } from './lib/logger.js';
import { bullConnection, closeRedis } from './lib/redis.js';
import { reportError } from './lib/error-report.js';
import { BEAT_EVERY_MS, recordWorkerStart, workerBeat } from './lib/worker-heartbeat.js';

// 3 Dec 2026 (QA: 201 restarts): an 'error' event with no listener, or a stray rejected promise, ended the process
// and PM2 restarted it. Both are logged (and reported) now; only a real uncaught exception still exits.
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  logger.error({ err }, 'worker: unhandled rejection');
  void reportError({ source: 'worker', where: 'process', name: 'UnhandledRejection', message: err.message }).catch(() => undefined);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'worker: uncaught exception, exiting');
  void reportError({ source: 'worker', where: 'process', name: err.name, message: err.message })
    .catch(() => undefined)
    .finally(() => setTimeout(() => process.exit(1), 500));
});
const logError = (what: string) => (err: Error) => logger.error({ err: err.message }, `worker: ${what} error`);

const prefix = `${config.REDIS_PREFIX}:bull`;
const queue = new Queue('maintenance', { connection: bullConnection(), prefix });
queue.on('error', logError('maintenance queue'));

for (const [name, job] of Object.entries(JOBS)) {
  // Cron patterns run in UTC whatever the server's timezone (Plot of the Day and the Weekly Top 10 count UTC days).
  await queue.upsertJobScheduler(name, job.every ? { every: job.every } : { pattern: job.pattern!, tz: 'UTC' }, {
    name,
    opts: { removeOnComplete: 50, removeOnFail: 100 },
  });
}

const worker = new Worker(
  'maintenance',
  async (job) => {
    const def = JOBS[job.name];
    if (!def) return null;
    const started = Date.now();
    const result = await def.run();
    logger.info({ job: job.name, ms: Date.now() - started, result }, 'job done');
    return result ?? null;
  },
  { connection: bullConnection(), prefix, concurrency: 2 },
);
worker.on('failed', (job, err) => logger.error({ job: job?.name, err }, 'job failed'));
worker.on('error', logError('maintenance worker')); // e.g. Redis dropped: BullMQ reconnects by itself

// Outgoing email: retries with backoff and the provider's rate limit (see src/email/queue.ts).
const emailWorker = createEmailWorker();
emailWorker.on('error', logError('email worker'));

// Start count + heartbeat, shown by /v1/health and /readyz (QA: restart loop visible from outside).
const startedAt = Date.now();
const beat = () => workerBeat(startedAt).catch((err: Error) => logger.warn({ err: err.message }, 'worker: heartbeat failed'));
void recordWorkerStart(startedAt).catch((err: Error) => logger.warn({ err: err.message }, 'worker: start not recorded'));
void beat();
const beatTimer = setInterval(beat, BEAT_EVERY_MS);
beatTimer.unref();

logger.info(`Worker started (${Object.keys(JOBS).length} scheduled jobs, env ${config.APP_ENV})`);

// Tiny health endpoint so deploy scripts and monitors can check the worker (WORKER_HEALTH_PORT).
const health = createServer((req, res) => {
  if (req.url === '/healthz') {
    const up = worker.isRunning() && emailWorker.isRunning();
    res.writeHead(up ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: up, jobs: Object.keys(JOBS).length, env: config.APP_ENV }));
  } else {
    res.writeHead(404).end();
  }
});
// A busy port (another process on WORKER_HEALTH_PORT) used to crash the worker on every start: the jobs keep running.
health.on('error', (err: NodeJS.ErrnoException) => logger.error({ code: err.code, port: config.WORKER_HEALTH_PORT }, 'worker: health endpoint not started'));
health.listen(config.WORKER_HEALTH_PORT, config.HOST);
process.send?.('ready');

const shutdown = async () => {
  clearInterval(beatTimer);
  health.close();
  await emailWorker.close();
  await worker.close();
  await queue.close();
  await pool.end();
  await closeRedis();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
