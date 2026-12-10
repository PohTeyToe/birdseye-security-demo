// Drafts one weekly customer summary per site with Claude, through the Claude Code CLI.
// Runs offline on a developer machine signed in to Claude Code. No API key is read or stored.
// Output goes to data/ai-drafts.json, which the site ships as-is. The check runs on it later.
// Run: npm run draft
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { SUMMARY_WEEK } from '../src/lib/data.ts';
import { buildSummaryFacts } from '../src/lib/summaryFacts.ts';
import { dataPath, loadFromDisk } from './load.ts';

const MODEL = 'claude-sonnet-5-5';
const ARGS = ['-p', '--model', MODEL];

const PROMPT_TEMPLATE = `You write the weekly service summary that a customer success manager at a remote yard monitoring company sends to a client. Monitoring agents watch the client's yard on camera and report events to the client. The JSON below holds this week's computed facts for one site.

Write the summary as plain text in 2 short paragraphs, 90 to 150 words in total. No greeting, no sign-off, no headings, no bullet points, no markdown.
- Name the site and the week.
- Say how many events were reported and what kinds.
- Say how fast routine reports reached the client compared with the contract target.
- Cover each severe event (unauthorized entry or safety incident): its date and whether it was reported within the severe target. If there were none, say so.
- If any report missed its target, say so plainly.
Use only the facts in the JSON. Do not add numbers, dates, names or causes that are not there. Times are Eastern time.
Reply with the summary text only.

Facts:
{{FACTS}}`;

const ds = loadFromDisk();
const drafts = ds.contracts.map((c) => {
  const facts = buildSummaryFacts(ds.events, c, ds.accountFor(c), SUMMARY_WEEK);
  const prompt = PROMPT_TEMPLATE.replace('{{FACTS}}', JSON.stringify(facts, null, 2));
  const started = Date.now();
  const run = spawnSync('claude', ARGS, { input: prompt, encoding: 'utf8', timeout: 300_000 });
  if (run.status !== 0) throw new Error(`claude exited ${run.status} for ${c.siteName}: ${run.stderr}`);
  const text = run.stdout.trim();
  console.log(`${c.siteName}: ${text.split(/\s+/).length} words in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  return { siteId: c.siteId, site: c.siteName, facts, text };
});

writeFileSync(
  dataPath('ai-drafts.json'),
  JSON.stringify(
    {
      note: 'AI-drafted by Claude. Saved exactly as returned, not edited. Checked in the app against the computed metrics.',
      model: MODEL,
      command: `claude ${ARGS.join(' ')} < prompt`,
      generatedAt: new Date().toISOString(),
      week: SUMMARY_WEEK,
      promptTemplate: PROMPT_TEMPLATE,
      drafts,
    },
    null,
    2,
  ) + '\n',
);
console.log(`Saved ${drafts.length} drafts to data/ai-drafts.json`);
