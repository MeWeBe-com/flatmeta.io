import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { TRUSTED_PROXIES } from '../src/lib/trust-proxy.js';

/**
 * 28 Nov 2026: with `trustProxy: true` the client address was the left-most X-Forwarded-For entry, which the visitor
 * writes (Cloudflare and nginx append, they do not replace), so per-IP limits followed a made-up header.
 */
describe('client address behind nginx', () => {
  const build = async () => {
    const app = Fastify({ trustProxy: TRUSTED_PROXIES });
    app.get('/ip', async (req) => ({ ip: req.ip }));
    await app.ready();
    return app;
  };

  it('uses the address nginx appended, not one the visitor wrote', async () => {
    const app = await build();
    // Visitor sent "X-Forwarded-For: 198.51.100.7"; Cloudflare appended the real client, nginx appended $remote_addr.
    const res = await app.inject({ url: '/ip', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.5, 203.0.113.5' } });
    expect(res.json().ip).toBe('203.0.113.5');
    await app.close();
  });

  it('does not trust a forwarded header from a public address', async () => {
    const app = await build();
    const res = await app.inject({ url: '/ip', remoteAddress: '203.0.113.9', headers: { 'x-forwarded-for': '198.51.100.7' } });
    expect(res.json().ip).toBe('203.0.113.9');
    await app.close();
  });

  it('skips a Cloudflare edge when nginx did not rewrite $remote_addr from CF-Connecting-IP', async () => {
    const app = await build();
    // nginx appended the Cloudflare edge (162.158.x) as $remote_addr; Cloudflare had appended the real client.
    const res = await app.inject({ url: '/ip', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.5, 162.158.10.20' } });
    expect(res.json().ip).toBe('203.0.113.5');
    await app.close();
  });

  it('a made-up entry left of the real client is never used, however many there are', async () => {
    const app = await build();
    const res = await app.inject({ url: '/ip', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '10.0.0.1, 162.158.0.1, 198.51.100.7, 203.0.113.5' } });
    expect(res.json().ip).toBe('203.0.113.5');
    await app.close();
  });
});
