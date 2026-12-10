// Runs the same check the site runs on every saved AI draft and prints each problem.
// Exits 1 if any draft fails, so it can gate a CI step.
// Run: npm run check-drafts
import { readFileSync } from 'node:fs';
import { checkDraft } from '../src/lib/checkDraft.ts';
import { SUMMARY_WEEK } from '../src/lib/data.ts';
import { buildSummaryFacts, factChanges } from '../src/lib/summaryFacts.ts';
import { dataPath, loadFromDisk } from './load.ts';

const ds = loadFromDisk();
const saved = JSON.parse(readFileSync(dataPath('ai-drafts.json'), 'utf8'));
const sites = ds.contracts.map((c) => ({ site: c.siteName, client: ds.accountFor(c).Account_Name }));
let failed = 0;
for (const d of saved.drafts) {
  const c = ds.contracts.find((x) => x.siteId === d.siteId);
  if (!c) throw new Error(`No contract for ${d.siteId}`);
  const facts = buildSummaryFacts(ds.events, c, ds.accountFor(c), SUMMARY_WEEK);
  const changes = factChanges(d.facts, facts);
  if (changes.length) console.log(`  ${c.siteName}: Claude was given different facts (${changes.join('; ')}). Checked against the current facts.`);
  const r = checkDraft(d.text, facts, sites);
  const weak = r.claims.filter((x) => x.weak).length;
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${c.siteName}  (${r.claims.length} claims checked${weak ? `, ${weak} by value only` : ''})`);
  for (const p of r.problems) console.log(`      "${p.text}": ${p.detail}`);
  if (!r.pass) failed++;
}
console.log(`${saved.drafts.length - failed} of ${saved.drafts.length} drafts pass.`);
process.exitCode = failed ? 1 : 0;
