/**
 * Checks the Google sign-in settings in this server's .env against Google, without signing anyone in and without
 * printing the secret.
 *   npm run google:check -w flatmeta-api
 * It sends Google a made-up authorization code. Google checks the client ID and secret first:
 * - invalid_grant: the ID and secret match (the made-up code is the only thing wrong). Good.
 * - invalid_client / unauthorized_client: the secret does not belong to this client ID (copy both again from the
 *   same OAuth client in Google Cloud → APIs & Services → Credentials), or the client was deleted.
 */
import { config } from '../src/config.js';
import { exchangeGoogleCode, googleRedirectUri } from '../src/routes/auth.js';

const id = config.GOOGLE_CLIENT_ID;
const secret = config.GOOGLE_CLIENT_SECRET;
console.log(`GOOGLE_CLIENT_ID: ${id ? `${id.slice(0, 12)}…${id.slice(-27)}` : 'NOT SET'}`);
console.log(`GOOGLE_CLIENT_SECRET: ${secret ? `set (${secret.length} characters, starts ${secret.slice(0, 7)}…)` : 'NOT SET'}`);
console.log(`Redirect URI this server uses (must be listed in the OAuth client): ${googleRedirectUri()}`);
if (!id || !secret) {
  console.log('✗ Google sign-in is off: both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are needed.');
  process.exit(1);
}
const r = await exchangeGoogleCode('4/0-flatmeta-google-check');
if (r.ok) {
  console.log('? Google accepted a made-up code, which should never happen.');
  process.exit(1);
}
if (r.error === 'invalid_grant') {
  console.log('✓ The client ID and secret match: Google only rejected the made-up code (invalid_grant).');
  process.exit(0);
}
console.log(`✗ Google answered ${r.status} ${r.error}${r.description ? `: ${r.description}` : ''}`);
if (r.error === 'invalid_client' || r.error === 'unauthorized_client') console.log('  The secret does not belong to this client ID. Copy both again from the same OAuth client ("FlatMeta web"), then rebuild.');
if (r.error === 'network') console.log('  This server could not reach oauth2.googleapis.com.');
process.exit(1);
