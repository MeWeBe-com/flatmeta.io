/**
 * Which proxies may set the client address. `trustProxy: true` took the LEFT-most X-Forwarded-For entry, which the
 * visitor writes: Cloudflare and nginx append to it, they do not replace it. Any request could then pick its own
 * address, so every per-IP limit (sign-in code mail, rate limits, the visitor hash) could be stepped around by sending
 * a new made-up X-Forwarded-For each time (checked live on 28 Nov 2026: the rate-limit bucket followed the header).
 *
 * Trusted hops, walked from the right of X-Forwarded-For:
 * - the local ones (nginx on 127.0.0.1, or a private Docker network);
 * - Cloudflare's published edge ranges (https://www.cloudflare.com/ips/, 30 Nov 2026). With them, req.ip is the
 *   visitor whether or not nginx rewrites $remote_addr from CF-Connecting-IP: if it does, the last entry is already
 *   the visitor; if it does not, the last entry is a Cloudflare edge, which is skipped to reach the address Cloudflare
 *   appended. Without them, every visitor behind one edge would share one rate-limit bucket.
 * Nobody outside these ranges can add a trusted hop, so a made-up entry further left is never used.
 */
export const CLOUDFLARE_RANGES = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
] as const;

export const TRUSTED_PROXIES: string[] = ['loopback', 'linklocal', 'uniquelocal', ...CLOUDFLARE_RANGES];
