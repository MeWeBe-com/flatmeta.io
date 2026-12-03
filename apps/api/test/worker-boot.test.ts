import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 3 Dec 2026 (QA: the worker had restarted 201 times): a busy WORKER_HEALTH_PORT, a Redis 'error' event or a stray
 * rejected promise must not end the worker. Here the health port is taken before it starts: it logs that and keeps
 * running its jobs, then stops cleanly on SIGTERM.
 */
const apiDir = fileURLToPath(new URL('..', import.meta.url));

describe('worker start-up', () => {
  it('a busy health port is logged, not fatal; SIGTERM still exits cleanly', async () => {
    const blocker: Server = createServer();
    const port = await new Promise<number>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve((blocker.address() as { port: number }).port)));
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
      cwd: apiDir,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        APP_ENV: 'development',
        DATABASE_URL: process.env.DATABASE_URL_TEST ?? 'postgres://flatmeta:flatmeta@localhost:5432/flatmeta_test',
        REDIS_URL: process.env.REDIS_URL_TEST ?? 'redis://localhost:6379/15',
        REDIS_PREFIX: `fm-worker-test-${Date.now()}`,
        WORKER_HEALTH_PORT: String(port),
        HOST: '127.0.0.1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += String(d)));
    child.stderr.on('data', (d) => (out += String(d)));
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    try {
      const deadline = Date.now() + 40_000;
      while (Date.now() < deadline && !(/Worker started/.test(out) && /health endpoint not started/.test(out))) await new Promise((r) => setTimeout(r, 200));
      expect(out, out.slice(-2000)).toMatch(/Worker started/);
      expect(out).toMatch(/health endpoint not started/);
      expect(out).toMatch(/EADDRINUSE/);
      await new Promise((r) => setTimeout(r, 1500));
      expect(child.exitCode, `still running:\n${out.slice(-1500)}`).toBeNull();
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
      blocker.close();
    }
  }, 60_000);
});
