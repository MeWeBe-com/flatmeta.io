import { describe, expect, it } from 'vitest';
import { cleanPath, cleanSourceTag } from '../src/lib/users.js';
import { encodeOauthMeta, parseOauthCookie } from '../src/routes/auth.js';

/** Sign-up source (migration 0016): which page a new account came from, kept as a path and a short tag only. */
describe('sign-up source', () => {
  it('keeps site paths and drops query strings, outside URLs and odd characters', () => {
    expect(cleanPath('/pricing')).toBe('/pricing');
    expect(cleanPath('/brands/city/seoul?utm_source=x&email=a@b.c')).toBe('/brands/city/seoul');
    expect(cleanPath('/p/emirates#top')).toBe('/p/emirates');
    expect(cleanPath('https://evil.example/x')).toBeNull();
    expect(cleanPath('//evil.example/x')).toBeNull();
    expect(cleanPath('/<script>')).toBeNull();
    expect(cleanPath(undefined)).toBeNull();
    expect(cleanPath(`/${'a'.repeat(300)}`)?.length).toBe(200);
  });

  it('keeps short lower-case source tags only', () => {
    expect(cleanSourceTag('MeWeBe')).toBe('mewebe');
    expect(cleanSourceTag('ref:news.ycombinator.com')).toBe('ref:news.ycombinator.com');
    expect(cleanSourceTag('a b')).toBeNull();
    expect(cleanSourceTag('')).toBeNull();
  });

  it('carries the source through the Google cookie and reads old cookies the same as before', () => {
    const meta = encodeOauthMeta({ f: '/pricing', lp: '/r/manchester', src: 'mewebe', ref: 'abcd1234' });
    expect(meta).not.toContain('|');
    const parsed = parseOauthCookie(`st8|${meta}|/pricing?x=1|y`);
    expect(parsed).toEqual({ state: 'st8', meta: { f: '/pricing', lp: '/r/manchester', src: 'mewebe', ref: 'abcd1234' }, next: '/pricing?x=1|y' });
    expect(parseOauthCookie('st8|/explore')).toEqual({ state: 'st8', meta: { f: null, lp: null, src: null, ref: null }, next: '/explore' });
    expect(parseOauthCookie('st8|m.!!notbase64|/')).toMatchObject({ state: 'st8', next: '/' });
    expect(parseOauthCookie(undefined).state).toBe('');
  });
});
