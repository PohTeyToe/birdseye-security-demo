import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkDraft } from '../src/lib/checkDraft.ts';
import { SUMMARY_WEEK } from '../src/lib/data.ts';
import { buildSummaryFacts, factChanges } from '../src/lib/summaryFacts.ts';
import { dataPath, loadFromDisk } from '../scripts/load.ts';

// These run on the committed data files, so they fail if the data, the drafts or the check drift apart.
const ds = loadFromDisk();
const sites = ds.contracts.map((c) => ({ site: c.siteName, client: ds.accountFor(c).Account_Name }));
const factsFor = (siteId: string) => {
  const c = ds.contracts.find((x) => x.siteId === siteId)!;
  return buildSummaryFacts(ds.events, c, ds.accountFor(c), SUMMARY_WEEK);
};
const json = (name: string) => JSON.parse(readFileSync(dataPath(name), 'utf8'));

describe('committed data', () => {
  it('skips exactly the two planted bad rows', () => {
    expect(ds.rejected.map((r) => r.reason)).toEqual([
      'reported_at is blank or not a timestamp',
      'reported_at is earlier than seen_at',
    ]);
  });

  it('joins every contract to a Zoho account', () => {
    expect(ds.contracts.map((c) => ds.accountFor(c).Account_Name)).toHaveLength(6);
  });

  const saved = json('ai-drafts.json');
  // The drafts were made before the rounding fix, so two sites were given a value rounded the wrong way.
  // Every other fact the model got still matches.
  it('has Claude drafts made from the current data, apart from the two rounding fixes', () => {
    const changes = Object.fromEntries(
      (saved.drafts as { siteId: string; facts: unknown }[]).map((d) => [d.siteId, factChanges(d.facts, factsFor(d.siteId))]),
    );
    expect(changes).toEqual({
      S1: ['routine_events.p90_minutes_to_report: 3.1 -> 3.2'],
      S2: ['severe_events.list.0.minutes_to_report: 2.8 -> 2.9'],
      S3: [],
      S4: [],
      S5: [],
      S6: [],
    });
  });

  it('rounds Kestrel\'s p90 (189 s) and the Nov 30 Lakeshore entry (171 s) up', () => {
    expect(factsFor('S1').routine_events.p90_minutes_to_report).toBe(3.2);
    expect(factsFor('S2').severe_events.list[0]).toMatchObject({ date: '2026-11-30', minutes_to_report: 2.9 });
  });

  // The real result on the saved, unedited Claude drafts. Two state the p90 backwards
  // ("the slowest 10 percent took X minutes or less"). Kestrel's repeats the p90 it was given, 3.1,
  // which was rounded the wrong way before the fix; the right value is 3.2.
  const expectedProblems: Record<string, string[]> = { S1: ['3.1'], S3: ['4.3'], S4: ['3.5'] };
  for (const d of saved.drafts as { siteId: string; site: string; text: string }[]) {
    const want = expectedProblems[d.siteId] ?? [];
    it(`Claude draft for ${d.site} ${want.length ? `fails on ${want.join(', ')}` : 'passes'}`, () => {
      expect(checkDraft(d.text, factsFor(d.siteId), sites).problems.map((p) => p.text)).toEqual(want);
    });
  }
});
