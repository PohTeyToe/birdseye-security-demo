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
  // Lakeshore has no mismatch, but "One did not." and "twice on December 6" carry no label the check
  // can read, so it gets "review" instead of a pass.
  const expected: Record<string, { verdict: string; problems?: string[]; unchecked?: string[] }> = {
    S1: { verdict: 'fail', problems: ['3.1'] },
    S2: { verdict: 'review', unchecked: ['One', 'twice'] },
    S3: { verdict: 'fail', problems: ['4.3'] },
    S4: { verdict: 'fail', problems: ['3.5'] },
    S5: { verdict: 'pass' },
    S6: { verdict: 'pass' },
  };
  const drafts = saved.drafts as { siteId: string; site: string; text: string }[];
  for (const d of drafts) {
    const want = expected[d.siteId];
    it(`Claude draft for ${d.site}: ${want.verdict}`, () => {
      const r = checkDraft(d.text, factsFor(d.siteId), sites);
      expect([r.verdict, r.problems.map((p) => p.text), r.unchecked.map((u) => u.text)]).toEqual([
        want.verdict,
        want.problems ?? [],
        want.unchecked ?? [],
      ]);
    });
  }

  it('counts 140 claims, 3 mismatches and 2 unchecked numbers across the six drafts', () => {
    const rs = drafts.map((d) => checkDraft(d.text, factsFor(d.siteId), sites));
    const sum = (f: (r: (typeof rs)[number]) => number) => rs.reduce((n, r) => n + f(r), 0);
    expect([sum((r) => r.claims.length), sum((r) => r.problems.length), sum((r) => r.unchecked.length)]).toEqual([140, 3, 2]);
  });

  // Its own definition of a number, kept apart from the check's, so a gap in the check shows up here.
  const NUMBER =
    /\d+|\b(?:none|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|half|once|twice|first|second|third|\w+th)\b/gi;
  it('leaves no number in any saved draft neither checked nor listed', () => {
    for (const d of drafts) {
      const r = checkDraft(d.text, factsFor(d.siteId), sites);
      const spans = [...r.claims, ...r.unchecked, ...r.notFigures].filter((c) => c.start >= 0);
      const loose = [...d.text.matchAll(NUMBER)]
        .filter((m) => !/^(?:month|week|north|south|path|truth|both|with|worth|health|growth|depth|length)$/i.test(m[0]))
        .filter((m) => !spans.some((c) => c.start <= m.index && m.index + m[0].length <= c.end))
        .map((m) => m[0]);
      expect(loose, d.site).toEqual([]);
    }
  });

  // Review finding: a number word with no label next to it was skipped without a trace.
  it('fails Harbourview\'s draft when its routine miss count is changed', () => {
    const d = (saved.drafts as { siteId: string; text: string }[]).find((x) => x.siteId === 'S6')!;
    const text = d.text.replace('two routine and two severe', 'nine routine and two severe');
    expect(text).not.toBe(d.text);
    const r = checkDraft(text, factsFor('S6'), sites);
    expect(r.pass).toBe(false);
    expect(r.problems.map((p) => p.text)).toEqual(['nine']);
    expect(r.problems[0].detail).toContain('routine reports that missed target = 2');
  });
});
