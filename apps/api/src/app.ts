import { registerUsercontentGuard } from './lib/usercontent.js';
import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { release, reportError } from './lib/error-report.js';
import { pool } from './db/client.js';
import { z } from 'zod';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { redis } from './lib/redis.js';
import authPlugin from './plugins/auth.js';
import { registerRoutes } from './routes/index.js';
import { registerMcp } from './mcp/http.js';
import { TRUSTED_PROXIES } from './lib/trust-proxy.js';
import { workerStatus } from './lib/worker-heartbeat.js';
import { pathOnly, urlHasEmail } from './lib/url-privacy.js';

const trustProxy = () => (config.TRUST_PROXY ? TRUSTED_PROXIES : false);

export async function buildApp() {
  const app = Fastify({
    loggerInstance: logger,
    trustProxy: trustProxy(),
    bodyLimit: 2 * 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // 10 Dec 2026 (privacy): no email address in a URL (lib/url-privacy.ts). Tests fail the request, so any route,
  // link or prefetch that puts one there fails CI; production logs the path (never the address) to find the caller.
  app.addHook('onRequest', async (req, reply) => {
    if (!urlHasEmail(req.url)) return;
    if (config.NODE_ENV === 'test') return reply.status(500).send({ error: { code: 'email_in_url', message: `An email address is in the URL of ${req.method} ${pathOnly(req.url)}` } });
    req.log.warn({ method: req.method, path: pathOnly(req.url) }, 'email address in a request URL');
  });

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } });
  await app.register(cors, {
    // The web app calls the API on the same origin; CORS is for third-party API-key clients (no cookies).
    origin: true,
    credentials: false,
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, {
    global: true,
    hook: 'preHandler', // after auth, so signed-in users are limited per account
    max: config.RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    redis: config.NODE_ENV === 'test' ? undefined : redis,
    // A Redis outage must not turn every request into a 500: let requests through until it is back.
    skipOnError: true,
    nameSpace: `${config.REDIS_PREFIX}:rl:`,
    keyGenerator: (req) => req.user?.id ?? req.ip,
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429,
      error: { code: 'rate_limited', message: `Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)}s.` },
    }),
  });
  await app.register(websocket);

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'FlatMeta API',
        version: '2.0.0',
        description:
          'The FlatMeta REST API: explore the world map, search and manage plots, organisations, game progress and billing.\n\nAuthenticate with a session cookie (web app) or `Authorization: Bearer fm_live_…` (API keys from Dashboard → Developers). An MCP server is available at `/mcp`.',
      },
      servers: [{ url: config.API_URL }],
      components: {
        securitySchemes: {
          apiKey: { type: 'http', scheme: 'bearer', description: 'API key: fm_live_…' },
          session: { type: 'apiKey', in: 'cookie', name: 'fm_session' },
        },
      },
      security: [{ apiKey: [] }, { session: [] }],
      tags: [
        { name: 'auth' }, { name: 'me' }, { name: 'world' }, { name: 'plots' }, { name: 'regions' }, { name: 'social' },
        { name: 'search' }, { name: 'ai' }, { name: 'orgs' }, { name: 'billing' }, { name: 'showcase' }, { name: 'admin' },
      ],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs', uiConfig: { docExpansion: 'list', deepLinking: true } });
  registerUsercontentGuard(app); // before auth: the usercontent host never sees cookies

  await app.register(authPlugin);

  if (config.STORAGE_DRIVER === 'local') {
    const dir = path.resolve(config.MEDIA_DIR);
    mkdirSync(dir, { recursive: true });
    // In production nginx serves /media directly; this is for development.
    await app.register(fastifyStatic, { root: dir, prefix: '/media/', decorateReply: false, maxAge: '365d', immutable: true });
  }

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(400).send({ error: { code: 'validation_error', message: 'Some fields are not valid', details: err.validation } });
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: { code: err.code ?? 'error', message: err.message } });
    }
    req.log.error({ err }, 'Unhandled error');
    void reportError({ source: 'api', where: `${req.method} ${req.routeOptions?.url ?? req.url.split('?')[0]}`, name: err.name, message: err.message });
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  });
  app.setNotFoundHandler((req, reply) => reply.status(404).send({ error: { code: 'not_found', message: `No route for ${req.method} ${req.url}` } }));

  app.get('/healthz', { schema: { hide: true } }, async () => {
    await redis.ping();
    return { ok: true, env: config.APP_ENV, time: new Date().toISOString() };
  });
  // GL6: the uptime check URL (https://<site>/api/v1/health): database and Redis round trips, the release and uptime.
  // 200 when both answer, 503 otherwise (so an uptime monitor alerts). No secrets, no counts that need auth.
  app.get('/v1/health', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { tags: ['world'], summary: 'Health: database, Redis, release, uptime' } }, async (_req, reply) => {
    const timed = async (fn: () => Promise<unknown>) => {
      const t = Date.now();
      try {
        await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]);
        return { ok: true, ms: Date.now() - t };
      } catch {
        return { ok: false, ms: Date.now() - t };
      }
    };
    const [database, cache] = await Promise.all([timed(() => pool.query('select 1')), timed(() => redis.ping())]);
    const worker = await workerStatus().catch(() => null); // informative: the API is ready without it
    const ok = database.ok && cache.ok;
    reply.header('cache-control', 'no-store');
    return reply.status(ok ? 200 : 503).send({ ok, env: config.APP_ENV, release, uptimeSeconds: Math.round(process.uptime()), database, redis: cache, worker, time: new Date().toISOString() });
  });
  // GL6: browser errors from the web app (error boundaries), forwarded to the error webhook. Rate-limited, scrubbed.
  app.post(
    '/v1/client-errors',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { hide: true, body: z.object({ where: z.string().max(200), name: z.string().max(100).default('Error'), message: z.string().max(500), digest: z.string().max(64).optional() }) } },
    async (req, reply) => {
      req.log.warn({ where: req.body.where, name: req.body.name, digest: req.body.digest }, 'client error');
      void reportError({ source: 'web', where: req.body.where, name: req.body.name, message: `${req.body.message}${req.body.digest ? ` (digest ${req.body.digest})` : ''}` });
      return reply.status(204).send();
    },
  );
  app.get('/', { schema: { hide: true } }, async () => ({ name: 'FlatMeta API', version: '2.0.0', docs: '/docs', openapi: '/openapi.json', mcp: '/mcp' }));
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  await registerRoutes(app);
  await registerMcp(app);
  return app;
}

/** A minimal app that serves only /mcp (and /healthz); used when MCP_PORT is set. */
export async function buildMcpApp() {
  const app = Fastify({ loggerInstance: logger, trustProxy: trustProxy(), bodyLimit: 2 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(authPlugin);
  app.get('/healthz', async () => ({ ok: true, mcp: true }));
  await registerMcp(app as unknown as App);
  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
