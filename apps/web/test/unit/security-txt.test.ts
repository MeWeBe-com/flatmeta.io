import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** RFC 9116: Canonical must be the URL the file is served from; the site serves www (the apex 301s to it). */
describe('/.well-known/security.txt', () => {
  const text = readFileSync(join(__dirname, '../../public/.well-known/security.txt'), 'utf8');
  const field = (name: string) => text.match(new RegExp(`^${name}: (.+)$`, 'm'))?.[1]?.trim();
  it('names the www URL it is served from, a contact and a future expiry', () => {
    expect(field('Canonical')).toBe('https://www.flatmeta.io/.well-known/security.txt');
    expect(field('Contact')).toMatch(/^(mailto:|https:\/\/)/);
    expect(new Date(field('Expires')!).getTime()).toBeGreaterThan(Date.now());
  });
});
