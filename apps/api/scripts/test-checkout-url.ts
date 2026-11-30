/**
 * Prints the hidden live test checkout URL (services/test-checkout.ts). The token is derived from SESSION_SECRET,
 * which this script never prints.
 *   npm run test-checkout:url -w flatmeta-api
 */
import { config, publicSiteUrl, stripeMode } from '../src/config.js';
import { testCheckoutEnabled, testCheckoutPath } from '../src/services/test-checkout.js';

console.log(`${publicSiteUrl()}${testCheckoutPath()}`);
if (!testCheckoutEnabled()) console.log(`(off here: it works only with APP_ENV=production and a live Stripe key; now APP_ENV=${config.APP_ENV}, key ${stripeMode()})`);
process.exit(0);
