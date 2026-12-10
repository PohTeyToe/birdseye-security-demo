// Runs the same check the site runs on every saved AI draft. Prints each mismatch and each
// number it could not check. Exits 1 unless every draft passes clean, so it can gate a CI step.
// Run: npm run check-drafts
import { readFileSync } from 'node:fs';
import { checkDraft } from '../src/lib/checkDraft.ts';
import { SUMMARY_WEEK } from '../src/lib/data.ts';
import { buildSummaryFacts, factChanges } from '../src/lib/summaryFacts.ts';
import { dataPath, loadFromDisk } from './load.ts';

const ds = loadFromDisk();
const saved = JSON.parse(readFileSync(dataPath('ai-drafts.json'), 'utf8'));
const sites = ds.contracts.map((c) => ({ site: c.siteName, client: ds.accountFor(c).Account_Name }));
const LABEL = { pass: 'PASS', review: 'REVIEW', fail: 'FAIL' };
const count = { pass: 0, review: 0, fail: 0 };
for (const d of saved.drafts) {
  const c = ds.contracts.find((x) => x.siteId === d.siteId);
  if (!c) throw new Error(`No contract for ${d.siteId}`);
  const facts = buildSummaryFacts(ds.events, c, ds.accountFor(c), SUMMARY_WEEK);
  const changes = factChanges(d.facts, facts);
  if (changes.length) console.log(`  ${c.siteName}: Claude was given different facts (${changes.join('; ')}). Checked against the current facts.`);
  const r = checkDraft(d.text, facts, sites);
  const weak = r.claims.filter((x) => x.weak).length;
  console.log(
    `${LABEL[r.verdict].padEnd(6)}  ${c.siteName}  (${r.claims.length} claims checked${weak ? `, ${weak} by value only` : ''}, ${r.unchecked.length} not checked)`,
  );
  for (const p of r.problems) console.log(`      "${p.text}": ${p.detail}`);
  for (const u of r.unchecked) console.log(`      not checked "${u.text}": ${u.why}. In: ${u.sentence}`);
  count[r.verdict]++;
}
console.log(`${count.pass} of ${saved.drafts.length} drafts pass. Needs a read: ${count.review}. Fail: ${count.fail}.`);
process.exitCode = count.pass === saved.drafts.length ? 0 : 1;
