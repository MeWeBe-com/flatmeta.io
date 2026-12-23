/**
 * Y3.0: a real picture for the company plots already on the map: the company's own free-licence image from
 * Wikidata/Commons (mostly its headquarters), credited on the plot page. Only reserved (unclaimed) company plots whose
 * cover is still the procedural pattern; a cover someone chose is never replaced.
 *
 *   npm run company-land:photos                       # dry run: how many would get a photo, with examples
 *   npm run company-land:photos -- --country GB       # one country
 *   npm run company-land:photos -- --apply            # do it
 * With COMPANY_LAND_EXTERNAL_ART=true, plots without a free photo get a Google Flow prompt queued instead.
 */
import { pool } from '../src/db/client.js';
import { closeRedis } from '../src/lib/redis.js';
import { backfillCompanyPhotos } from '../src/companies/photos.js';

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
try {
  const apply = args.includes('--apply');
  const r = await backfillCompanyPhotos({ apply, country: arg('--country'), limit: arg('--limit') ? Number(arg('--limit')) : undefined, onProgress: (m) => console.log(m) });
  console.log(`${apply ? 'Done' : 'Dry run'}: ${r.checked} company plots checked · ${r.photo} ${apply ? 'got' : 'would get'} their own photo · ${r.queued} queued for Google Flow · ${r.none} keep the pattern · ${r.keptChosenCover} kept a chosen cover`);
  for (const e of r.examples) console.log(`  + ${e}`);
} finally {
  await pool.end();
  await closeRedis();
}
