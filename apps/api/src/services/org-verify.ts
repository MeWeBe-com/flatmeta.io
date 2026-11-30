import { eq } from 'drizzle-orm';
import { db, schema } from '../db/client.js';
import type { Organization } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { key, redis } from '../lib/redis.js';
import { dnsRecordFor, domainHasToken, newDnsToken } from './dns-verify.js';
import { registrableDomain } from './showcase-claim.js';

/**
 * Any organisation can earn the verified badge, not only companies with a reserved showcase plot.
 * The Business plan, /business and the pricing page all promise "a verified business badge"; before this,
 * `verifiedAt` was only ever set by a showcase claim, so a café that created an organisation and paid for
 * Business had no way to get it. The proof is the same as for showcase claims: a 6-digit code sent to an
 * address at the organisation's website domain, or a DNS TXT record on that domain. Paying never verifies.
 */
const DNS_TOKEN_TTL_S = 7 * 86400;
const dnsKey = (orgId: string) => key('orgverify', 'dns', orgId);

/** The registrable domain the organisation must prove, from its website. Throws if no website is set. */
export function orgDomain(org: Pick<Organization, 'website'>): string {
  if (!org.website) throw badRequest('Add your website to the organisation first: verification proves you control its domain.');
  try {
    return registrableDomain(new URL(org.website).hostname);
  } catch {
    throw badRequest('The organisation’s website address is not valid');
  }
}

/** Starts (or repeats) a DNS check: the same token is returned for 7 days so a record already added keeps working. */
export async function startOrgDns(org: Organization) {
  const domain = orgDomain(org);
  let token = await redis.get(dnsKey(org.id));
  if (!token) {
    token = newDnsToken();
    await redis.set(dnsKey(org.id), token, 'EX', DNS_TOKEN_TTL_S);
  }
  return { domain, record: dnsRecordFor(domain, token) };
}

export async function checkOrgDns(org: Organization): Promise<boolean> {
  const domain = orgDomain(org);
  const token = await redis.get(dnsKey(org.id));
  if (!token) throw badRequest('Start the DNS check first');
  if (!(await domainHasToken(domain, token))) return false;
  await markOrgVerified(org.id);
  await redis.del(dnsKey(org.id));
  return true;
}

/**
 * Public mailbox providers: anyone can open an address there, so an address at one proves nothing about an
 * organisation whose "website" is that provider (an organisation called "Gmail" with website gmail.com must not be
 * verifiable by any @gmail.com address). The email route refuses these domains; a DNS record still works (only the
 * real owner can add one). Registrable domains, as registrableDomain() returns them.
 */
export const PUBLIC_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'google.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'msn.com', 'microsoft.com',
  'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'apple.com', 'proton.me', 'protonmail.com',
  'pm.me', 'gmx.com', 'gmx.de', 'gmx.net', 'web.de', 'mail.com', 'mail.ru', 'yandex.com', 'yandex.ru', 'zoho.com', 'tutanota.com',
  'tuta.io', 'fastmail.com', 'hey.com', 'qq.com', '163.com', '126.com', 'naver.com', 'daum.net', 'seznam.cz', 'wp.pl', 'o2.pl',
  'libero.it', 'orange.fr', 'free.fr', 'laposte.net', 't-online.de', 'btinternet.com', 'sky.com', 'comcast.net', 'att.net',
  'verizon.net', 'rediffmail.com', 'outlook.de', 'outlook.fr', 'hotmail.fr', 'hotmail.de', 'yahoo.fr', 'yahoo.de',
]);

/** Throws when the organisation's domain is a public mailbox provider (verify with DNS instead). */
export function assertWorkEmailDomain(org: Pick<Organization, 'website'>) {
  const domain = orgDomain(org);
  if (PUBLIC_MAIL_DOMAINS.has(domain)) throw badRequest(`Anyone can get an address at ${domain}, so it can't verify an organisation. Use a DNS record on your own domain instead.`);
}

export async function markOrgVerified(orgId: string) {
  await db.update(schema.organizations).set({ verifiedAt: new Date(), updatedAt: new Date() }).where(eq(schema.organizations.id, orgId));
}
