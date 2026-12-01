-- 1 Dec 2026 (Najam): four Swedish company plots were labelled "Copenhagen". Before 28 Nov the company-land job took
-- the nearest featured city within 40 km in any country (fixed in 0012, companies/land.ts). The job never rewrites
-- existing plots, so the four existing ones are corrected here, from their coordinates:
--   alfa-laval 55.699 N 13.201 E, axis-communications 55.708 N 13.200 E, doro 55.710 N 13.196 E -> Lund
--   oatly-ab 55.872 N 12.880 E -> Landskrona
-- Data only (expand-only rules unchanged). Guarded: only these slugs, only in SE, only while the city still reads
-- Copenhagen, so running it again changes nothing. The page HTML is rendered from description_md.
UPDATE plots
SET showcase = jsonb_set(plots.showcase, '{city}', to_jsonb(v.city::text)),
    description_md = replace(plots.description_md, 'headquarters in Copenhagen', 'headquarters in ' || v.city)
FROM (VALUES ('alfa-laval', 'Lund'), ('axis-communications', 'Lund'), ('doro', 'Lund'), ('oatly-ab', 'Landskrona')) AS v(slug, city)
WHERE plots.slug = v.slug
  AND plots.country_code = 'SE'
  AND plots.showcase->>'city' = 'Copenhagen';
