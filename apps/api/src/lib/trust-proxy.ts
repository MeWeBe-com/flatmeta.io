/**
 * Which proxies may set the client address. `trustProxy: true` took the LEFT-most X-Forwarded-For entry, which the
 * visitor writes: Cloudflare and nginx append to it, they do not replace it. Any request could then pick its own
 * address, so every per-IP limit (sign-in code mail, rate limits, the visitor hash) could be stepped around by sending
 * a new made-up X-Forwarded-For each time (checked live on 28 Nov 2026: the rate-limit bucket followed the header).
 * Trusting only the local hops (nginx on 127.0.0.1, or a private Docker network) makes req.ip the address nginx
 * appended itself: $remote_addr, which nginx already sets from CF-Connecting-IP for Cloudflare's ranges.
 */
export const TRUSTED_PROXIES = 'loopback,linklocal,uniquelocal';
