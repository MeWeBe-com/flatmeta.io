import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { buildApp, type App } from '../src/app.js';
import { pool } from '../src/db/client.js';
import { closeRedis } from '../src/lib/redis.js';
import { googleRedirectUri } from '../src/routes/auth.js';

/**
 * 30 Nov 2026: Google sign-in landed on /login?error=google on production with no way to tell why. Every failure now
 * names its reason (log + ?reason=), and the redirect URI and the final redirects use the canonical www site.
 */
let app: App;
const saved = { id: config.GOOGLE_CLIENT_ID, secret: config.GOOGLE_CLIENT_SECRET };
beforeAll(async () => {
  config.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  config.GOOGLE_CLIENT_SECRET = 'test-secret';
  app = await buildApp(); // the Google routes exist only when both are set
  await app.ready();
});
afterAll(async () => {
  config.GOOGLE_CLIENT_ID = saved.id;
  config.GOOGLE_CLIENT_SECRET = saved.secret;
  vi.unstubAllGlobals();
  await app.close();
  await pool.end();
  await closeRedis();
});

const start = async (next = '/?claim') => {
  const res = await app.inject({ url: `/v1/auth/google?next=${encodeURIComponent(next)}` });
  const loc = new URL(res.headers.location as string);
  const cookie = (res.headers['set-cookie'] as string).split(';')[0]!;
  return { res, loc, state: loc.searchParams.get('state')!, cookie };
};
const callback = (q: string, cookie?: string) => app.inject({ url: `/v1/auth/google/callback?${q}`, headers: cookie ? { cookie } : {} });
const reason = (res: { headers: Record<string, unknown> }) => new URL(res.headers.location as string).searchParams.get('reason');

describe('Google sign-in', () => {
  it('/v1/features says whether Google sign-in is on (the sign-in box reads it at runtime)', async () => {
    expect(JSON.parse((await app.inject({ url: '/v1/features' })).body).googleAuth).toBe(true);
    const secret = config.GOOGLE_CLIENT_SECRET;
    config.GOOGLE_CLIENT_SECRET = undefined;
    try {
      expect(JSON.parse((await app.inject({ url: '/v1/features' })).body).googleAuth).toBe(false);
    } finally {
      config.GOOGLE_CLIENT_SECRET = secret;
    }
  });

  it('sends Google the redirect URI built from the canonical site', async () => {
    const { res, loc } = await start();
    expect(res.statusCode).toBe(302);
    expect(loc.origin).toBe('https://accounts.google.com');
    expect(loc.searchParams.get('redirect_uri')).toBe(googleRedirectUri());
  });

  it('production with a bare-domain APP_URL: the redirect URI is on www', () => {
    const was = { APP_URL: config.APP_URL, APP_ENV: config.APP_ENV, PRODUCTION_DOMAIN: config.PRODUCTION_DOMAIN };
    Object.assign(config, { APP_URL: 'https://flatmeta.io', APP_ENV: 'production', PRODUCTION_DOMAIN: 'flatmeta.io' });
    try {
      expect(googleRedirectUri()).toBe('https://www.flatmeta.io/api/v1/auth/google/callback');
    } finally {
      Object.assign(config, was);
    }
  });

  it('each failure says why: no cookie, wrong state, Google refusal, Google error', async () => {
    const { state, cookie } = await start();
    expect(reason(await callback(`code=x&state=${state}`))).toBe('no_state_cookie');
    expect(reason(await callback(`code=x&state=other`, cookie))).toBe('state_mismatch');
    expect(reason(await callback(`error=access_denied&state=${state}`, cookie))).toBe('google_access_denied');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_client', error_description: 'Unauthorized' }), { status: 401 })));
    const refused = await callback(`code=x&state=${state}`, cookie);
    expect(refused.headers.location).toMatch(/\/login\?error=google&reason=token_invalid_client$/);
    vi.unstubAllGlobals();
  });

  it('a good round trip signs in and returns to the page it started on', async () => {
    const { state, cookie } = await start('/?claim');
    const email = `g-${Date.now()}@test.dev`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
          const body = new URLSearchParams(String(init?.body));
          expect(body.get('redirect_uri')).toBe(googleRedirectUri()); // the same URI as the start, or Google refuses
          expect(body.get('client_secret')).toBe('test-secret');
          return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
        }
        return new Response(JSON.stringify({ email, email_verified: true, name: 'G Test' }), { status: 200 });
      }),
    );
    const res = await callback(`code=good&state=${state}`, cookie);
    vi.unstubAllGlobals();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/\/\?claim$/);
    expect(String(res.headers['set-cookie'])).toMatch(/fm_session=/);
  });
});
