import { sql, type SQL } from 'drizzle-orm';
import { config } from '../config.js';
import { schema } from '../db/client.js';

/**
 * Internal accounts (staff and QA) stay out of public, social-proof surfaces such as the home page Live feed
 * (Aku, 9 Dec 2026: the feed showed "FlatMeta QA unlocked Founder"). An account is internal when its address uses an
 * internal domain (INTERNAL_EMAIL_DOMAINS), starts with a QA prefix (INTERNAL_EMAIL_PREFIXES, the QA runs sign up as
 * flatmeta-qa-…@), is tagged +qa (name+qa@…, 31 Dec 2026: "Gentle Willow claimed QA test plot" was in the feed), or it
 * has a staff role (moderator, admin).
 */
const list = (v: string) => v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export const internalDomains = () => list(config.INTERNAL_EMAIL_DOMAINS);
export const internalPrefixes = () => list(config.INTERNAL_EMAIL_PREFIXES);

export function isInternalAccount(u: { email: string; role?: string | null }): boolean {
  const email = u.email.toLowerCase();
  const [local = '', domain = ''] = email.split('@');
  return (!!u.role && u.role !== 'user') || internalDomains().includes(domain) || internalPrefixes().some((p) => email.startsWith(p)) || /\+qa[0-9]*$/.test(local);
}

/** SQL: true when the user row `u` (an alias of users) is internal. Same rule as isInternalAccount. */
export function internalUserSql(u: typeof schema.users): SQL {
  const domains = internalDomains();
  const prefixes = internalPrefixes().map((p) => `${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  return sql`(${u.role} <> 'user'
    or split_part(lower(${u.email}::text), '@', 2) = any(${sql.raw(`array[${domains.map((d) => `'${d.replace(/'/g, "''")}'`).join(',')}]::text[]`)})
    or lower(${u.email}::text) like any(${sql.raw(`array[${prefixes.map((p) => `'${p.replace(/'/g, "''")}'`).join(',')}]::text[]`)})
    or split_part(lower(${u.email}::text), '@', 1) ~ '[+]qa[0-9]*$')`;
}
