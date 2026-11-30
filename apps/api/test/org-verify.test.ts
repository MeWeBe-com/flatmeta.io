import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/client.js';
import { closeRedis } from '../src/lib/redis.js';
import { setTxtResolver } from '../src/services/dns-verify.js';
import type { App } from '../src/app.js';
import { getApp, login } from './helpers.js';

let app: App;
beforeAll(async () => {
  app = await getApp();
});
afterAll(async () => {
  setTxtResolver(null);
  await app.close();
  await pool.end();
  await closeRedis();
});
const json = (res: { body: string }) => JSON.parse(res.body);

async function newOrg(website?: string) {
  const owner = await login();
  const res = json(await app.inject({ method: 'POST', url: '/v1/orgs', headers: owner.headers, payload: { name: `Cafe ${Date.now()}`, kind: 'business', website } }));
  return { owner, org: res.org as { id: string; verified: boolean } };
}
const verifiedAt = async (id: string) => (await db.select({ v: schema.organizations.verifiedAt }).from(schema.organizations).where(eq(schema.organizations.id, id)))[0]?.v ?? null;

describe('organisation verification (verified badge for any business, not only showcase claims)', () => {
  it('a new organisation starts unverified, and only its owner/admin can start verification', async () => {
    const { org } = await newOrg('https://www.example-cafe.test');
    expect(org.verified).toBe(false);
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns` })).statusCode).toBe(401);
    const stranger = await login();
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns`, headers: stranger.headers })).statusCode).toBe(403);
  });

  it('needs a website, and the email must be at its domain', async () => {
    const bare = await newOrg();
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${bare.org.id}/verify/dns`, headers: bare.owner.headers })).statusCode).toBe(400);
    const { owner, org } = await newOrg('https://shop.example-cafe.test/menu');
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/email`, headers: owner.headers, payload: { email: 'someone@gmail.com' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/code`, headers: owner.headers, payload: { email: 'someone@gmail.com', code: '123456' } })).statusCode).toBe(400);
    expect(await verifiedAt(org.id)).toBeNull();
  });

  it('an organisation whose website is a public mailbox provider cannot verify by email (DNS only)', async () => {
    const { owner, org } = await newOrg('https://mail.google.com');
    const res = await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/email`, headers: owner.headers, payload: { email: 'anyone@gmail.com' } });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.message).toMatch(/DNS record/);
    const gm = await newOrg('https://gmail.com');
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${gm.org.id}/verify/email`, headers: gm.owner.headers, payload: { email: 'anyone@gmail.com' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${gm.org.id}/verify/code`, headers: gm.owner.headers, payload: { email: 'anyone@gmail.com', code: '123456' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${gm.org.id}/verify/dns`, headers: gm.owner.headers })).statusCode).toBe(200);
    expect(await verifiedAt(gm.org.id)).toBeNull();
  });

  it('a wrong code does not verify', async () => {
    const { owner, org } = await newOrg('https://example-cafe.test');
    const res = await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/code`, headers: owner.headers, payload: { email: 'boss@example-cafe.test', code: '000000' } });
    expect(res.statusCode).toBe(400);
    expect(await verifiedAt(org.id)).toBeNull();
  });

  it('the DNS TXT record verifies the organisation; the same record is shown again on a repeat request', async () => {
    const { owner, org } = await newOrg('https://www.example-cafe.test');
    const start = json(await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns`, headers: owner.headers }));
    expect(start.domain).toBe('example-cafe.test');
    expect(start.record).toMatchObject({ type: 'TXT', host: '_flatmeta.example-cafe.test', value: expect.stringMatching(/^flatmeta-verify=[A-Za-z0-9]{24}$/) });
    const again = json(await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns`, headers: owner.headers }));
    expect(again.record.value).toBe(start.record.value);
    let records: string[][] = [];
    setTxtResolver(async (host) => (host === start.record.host ? records : []));
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns/check`, headers: owner.headers })).statusCode).toBe(400);
    records = [['flatmeta-verify=wrong']];
    expect((await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns/check`, headers: owner.headers })).statusCode).toBe(400);
    expect(await verifiedAt(org.id)).toBeNull();
    records = [[start.record.value]];
    expect(json(await app.inject({ method: 'POST', url: `/v1/orgs/${org.id}/verify/dns/check`, headers: owner.headers })).status).toBe('verified');
    expect(await verifiedAt(org.id)).not.toBeNull();
    const pub = json(await app.inject({ method: 'GET', url: `/v1/orgs/${(await db.select().from(schema.organizations).where(eq(schema.organizations.id, org.id)))[0]!.slug}` }));
    expect(pub.org.verified).toBe(true);
  });
});
