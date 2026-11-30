/**
 * Read-only: checks a folder of insights articles against the app's own rules (apps/web/src/lib/insights.ts, the
 * same code /insights, /sitemap-insights.xml and Admin → Insights use) before anyone publishes it. Writes nothing.
 *
 *   npx tsx --conditions=react-server scripts/check-insights.mts /opt/mewebe-seo/staged/flatmeta.io/insights
 *
 * For each .html file: what the app would do with it (listed, or 410 as off-topic) and every rule it breaks.
 * Exit code 0 when every article would be listed with no problems, 1 otherwise.
 */
import { articleProblems, insightArticles, offTopicWord } from '../apps/web/src/lib/insights.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: npx tsx --conditions=react-server scripts/check-insights.mts <folder>');
  process.exit(2);
}
const list = (await insightArticles(dir)).filter((a) => a.path !== '/insights/');
if (!list.length) {
  console.log(`${dir}: no articles (.html files) found`);
  process.exit(1);
}
let listed = 0;
let gone = 0;
let clean = 0;
for (const a of list) {
  const topic = offTopicWord(a);
  const problems = articleProblems(a);
  if (topic) gone++;
  else listed++;
  if (!problems.length) clean++;
  console.log(`${topic ? '410 ' : 'LIST'}  ${a.date}  ${a.path}  "${(a.title ?? '').slice(0, 70)}"`);
  for (const p of problems) console.log(`        - ${p}`);
}
console.log(`\n${list.length} articles: ${listed} would be listed, ${gone} off-topic (would answer 410); ${clean} break no rule.`);
process.exit(clean === list.length ? 0 : 1);
