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

export async function markOrgVerified(orgId: string) {
  await db.update(schema.organizations).set({ verifiedAt: new Date(), updatedAt: new Date() }).where(eq(schema.organizations.id, orgId));
}
