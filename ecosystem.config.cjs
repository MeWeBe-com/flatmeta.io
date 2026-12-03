// PM2 apps: web (Next.js), API, worker. Names carry the environment (flatmeta-web-staging,
// flatmeta-api-production, …) so staging and production live side by side under one user.
// Development keeps the bare names. Everything is read from the repo-root .env.
//   pm2 startOrReload ecosystem.config.cjs --update-env
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

// AD2: the auto-deploy starts the apps from the stable `current` symlink (FM_APP_ROOT), so a reload after a switch
// picks up the new release with zero downtime. By hand, the folder this file is in.
const root = process.env.FM_APP_ROOT || __dirname;
const envFile = path.join(root, '.env');
const fileEnv = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8')) : {};
const env = { ...fileEnv, ...process.env };
const appEnv = env.APP_ENV || 'production';
const suffix = appEnv === 'development' ? '' : `-${appEnv}`;
// Values already in the shell (e.g. `APP_URL=… pm2 start`) win over the file, like dotenv; unrelated shell variables are left alone.
const overrides = Object.fromEntries(Object.entries(process.env).filter(([k]) => k in fileEnv));
const base = { ...fileEnv, ...overrides, NODE_ENV: 'production', APP_ENV: appEnv, ...(process.env.RELEASE_SHA ? { RELEASE_SHA: process.env.RELEASE_SHA } : {}) };

module.exports = {
  apps: [
    {
      name: `flatmeta-web${suffix}`,
      cwd: path.join(root, 'apps/web'),
      script: path.join(root, 'node_modules/next/dist/bin/next'), // hoisted by npm workspaces
      // Bind to HOST (127.0.0.1 by default): only the Hestia/nginx proxy should reach the app, never the public IP.
      args: `start -H ${env.HOST || '127.0.0.1'} -p ${env.WEB_PORT || 3200}`,
      interpreter: 'node',
      exec_mode: 'fork',
      instances: 1,
      kill_timeout: 8000,
      max_memory_restart: '700M',
      env: base,
    },
    {
      name: `flatmeta-api${suffix}`,
      cwd: path.join(root, 'apps/api'),
      script: 'dist/src/server.js',
      exec_mode: 'fork',
      instances: 1,
      wait_ready: true,
      listen_timeout: 20000,
      kill_timeout: 8000,
      max_memory_restart: '700M',
      env: base,
    },
    {
      name: `flatmeta-worker${suffix}`,
      cwd: path.join(root, 'apps/api'),
      script: 'dist/src/worker.js',
      exec_mode: 'fork',
      instances: 1,
      kill_timeout: 15000,
      max_memory_restart: '500M',
      // 3 Dec 2026 (QA: 201 restarts, ~292 MB idle on staging): cap the heap below the 500M restart line so V8
      // collects garbage instead of PM2 killing the process; a crash right after start backs off (1 s, 2 s, 4 s…
      // up to 15 s) instead of looping, and a start only counts once the worker has stayed up 30 s.
      node_args: '--max-old-space-size=320',
      min_uptime: '30s',
      max_restarts: 50,
      exp_backoff_restart_delay: 1000,
      env: base,
    },
  ],
};
