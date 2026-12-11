import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pool } from '../src/db/client.js';
import { closeRedis } from '../src/lib/redis.js';
import { pathOnly, urlHasEmail } from '../src/lib/url-privacy.js';
import type { App } from '../src/app.js';
import { getApp, login } from './helpers.js';

/**
 * 10 Dec 2026 (Aku, privacy): email addresses never travel in a URL (they end up in nginx and Cloudflare logs).
 * In tests the API fails any request whose URL holds an address, so every other test file guards this too.
 */
let app: App;
beforeAll(async () => {
  app = await getApp();
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await closeRedis();
});

describe('no email address in a URL', () => {
  it('detects plain, percent-encoded and plus-encoded addresses; leaves ordinary URLs alone', () => {
    expect(urlHasEmail('/v1/x?email=ann@example.com')).toBe(true);
    expect(urlHasEmail('/v1/x?q=ann%40example.com')).toBe(true);
    expect(urlHasEmail('/v1/x?q=ann%2540example.com')).toBe(true); // double-encoded
    expect(urlHasEmail('/login?next=%2Fdashboard&ref=ab12cd34')).toBe(false);
    expect(urlHasEmail('/v1/users/ann_smith')).toBe(false);
    expect(urlHasEmail('/v1/plots/near?lat=51.5&lng=-0.12')).toBe(false);
    expect(pathOnly('/v1/x/ann@example.com?q=ann@example.com')).toBe('/v1/x/[redacted]');
  });

  it('the API refuses a URL that holds an address (in tests), so a new route or link doing it fails CI', async () => {
    const res = await app.inject({ url: '/v1/health?email=ann%40example.com' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('email_in_url');
    expect(res.body).not.toContain('ann@example.com');
  });

  it('public search and Ask FlatMeta take the term in a POST body too, with the same answer as GET (11 Dec 2026)', async () => {
    const get = await app.inject({ url: '/v1/search?q=london&limit=5' });
    const post = await app.inject({ method: 'POST', url: '/v1/search', payload: { q: 'london', limit: 5 } });
    expect(post.statusCode).toBe(200);
    expect(post.json()).toEqual(get.json());
    const byMail = await app.inject({ method: 'POST', url: '/v1/search', payload: { q: 'info@example.com' } });
    expect(byMail.statusCode).toBe(200);
    const ask = await app.inject({ method: 'POST', url: '/v1/ask', payload: { q: 'who owns info@example.com?' } });
    expect(ask.statusCode).toBe(200);
    expect(ask.json()).toMatchObject({ query: 'who owns info@example.com?', provider: expect.any(String) });
    expect((await app.inject({ method: 'POST', url: '/v1/ask', payload: { q: 'x' } })).statusCode).toBe(400); // same limits as GET
    expect((await app.inject({ url: '/v1/search?q=info%40example.com' })).json().error.code).toBe('email_in_url');
  });

  it('admin user search takes the term in a POST body; GET no longer takes a search term', async () => {
    const admin = await login(undefined, 'admin');
    const target = await login(`find-me-${randomUUID().slice(0, 8)}@test.dev`);
    const found = await app.inject({ method: 'POST', url: '/v1/admin/users/search', headers: admin.headers, payload: { q: target.user.email, limit: 10 } });
    expect(found.statusCode).toBe(200);
    expect((found.json() as { users: { id: string }[] }).users.map((u) => u.id)).toEqual([target.user.id]);
    expect((await app.inject({ url: '/v1/admin/users?q=find-me', headers: admin.headers })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/admin/users?limit=5', headers: admin.headers })).statusCode).toBe(200);
    const user = await login();
    expect((await app.inject({ method: 'POST', url: '/v1/admin/users/search', headers: user.headers, payload: { q: 'x' } })).statusCode).toBe(403);
  });
});
