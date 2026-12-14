import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dataPath, loadFromDisk } from '../scripts/load.ts';
import { checkDraft } from '../src/lib/checkDraft.ts';
import { SUMMARY_WEEK } from '../src/lib/data.ts';
import { suggestEdits } from '../src/lib/edits.ts';
import { siteMetrics } from '../src/lib/metrics.ts';
import { buildWeek, histogram, liveCounts, routineSpread, seenBy } from '../src/lib/playback.ts';
import { buildSummaryFacts } from '../src/lib/summaryFacts.ts';

const ds = loadFromDisk();
const week = buildWeek(ds.events, ds.contracts, SUMMARY_WEEK);
const sites = ds.contracts.map((c) => ({ site: c.siteName, client: ds.accountFor(c).Account_Name }));
const drafts: { siteId: string; text: string }[] = JSON.parse(readFileSync(dataPath('ai-drafts.json'), 'utf8')).drafts;
const factsFor = (siteId: string) => {
  const c = ds.contracts.find((x) => x.siteId === siteId)!;
  return buildSummaryFacts(ds.events, c, ds.accountFor(c), SUMMARY_WEEK);
};

describe('the week on the map clock', () => {
  it('holds exactly the events of the summary week, in the order they were seen', () => {
    const inWeek = ds.events.filter((e) => e.seenAt.slice(0, 10) >= SUMMARY_WEEK.start && e.seenAt.slice(0, 10) <= SUMMARY_WEEK.end);
    expect(week.events).toHaveLength(inWeek.length);
    expect(week.end - week.start).toBe(7 * 86400);
    for (let i = 1; i < week.events.length; i++) expect(week.events[i].seen).toBeGreaterThanOrEqual(week.events[i - 1].seen);
  });

  it('seenBy counts events at or before a time, matching a plain scan', () => {
    for (const t of [week.start - 1, week.start, week.start + 3600 * 13 + 17, week.events[100].seen, week.end]) {
      expect(seenBy(week, t)).toBe(week.events.filter((x) => x.seen <= t).length);
    }
  });

  it('once the last report lands, the live counts equal the weekly metrics for every site', () => {
    const live = liveCounts(week, week.last);
    for (const c of ds.contracts) {
      const m = siteMetrics(ds.events, c, SUMMARY_WEEK);
      expect(live.get(c.siteId)).toEqual({ events: m.total, severe: m.severe.count, late: m.misses.length });
    }
  });

  it('once the last report lands, the spread under the report gives the same median and p90 as the facts', () => {
    for (const c of ds.contracts) {
      const s = routineSpread(week, c.siteId, week.last);
      const m = siteMetrics(ds.events, c, SUMMARY_WEEK);
      expect([s.delays.length, s.medianSec, s.p90Sec]).toEqual([m.routine.count, m.routine.medianSec, m.routine.p90Sec]);
    }
  });

  it('a late report counts as late only once it has been reported, not when the event is seen', () => {
    const x = week.events.find((e) => e.late && !e.severe)!;
    const before = liveCounts(week, x.reported - 1).get(x.e.siteId)!.late;
    const after = liveCounts(week, x.reported).get(x.e.siteId)!.late;
    expect(after).toBe(before + 1);
    const site = (t: number) => routineSpread(week, x.e.siteId, t).delays.length;
    expect(site(x.reported) - site(x.reported - 1)).toBeGreaterThanOrEqual(1);
  });

  it('the clock runs past midnight to the last report of the week', () => {
    expect(week.last).toBe(Math.max(week.end, ...week.events.map((x) => x.reported)));
    expect(week.byReported.map((x) => x.e.id).sort()).toEqual(week.events.map((x) => x.e.id).sort());
  });

  it('histogram keeps every value and piles the long tail into the last bin', () => {
    const bins = histogram([0, 14, 15, 59, 600], 15, 60);
    expect(bins).toEqual([2, 1, 0, 2]);
    expect(bins.reduce((a, b) => a + b, 0)).toBe(5);
  });
});

describe('one-click edits', () => {
  it('fixing the backwards p90 sentence in Ironwood turns the draft into a pass', () => {
    const text = drafts.find((d) => d.siteId === 'S3')!.text;
    const fix = suggestEdits(text, factsFor('S3'), sites).find((e) => e.kind === 'fix')!;
    expect(fix.text).toContain('The slowest 10 percent took 4.3 minutes or more.');
    expect(checkDraft(fix.text, factsFor('S3'), sites).verdict).toBe('pass');
  });

  it("fixing Kestrel's p90 writes the log's value", () => {
    const text = drafts.find((d) => d.siteId === 'S1')!.text;
    const fix = suggestEdits(text, factsFor('S1'), sites).find((e) => e.kind === 'fix')!;
    expect(fix.text).toContain('90 percent arrived within 3.2 minutes');
    expect(checkDraft(fix.text, factsFor('S1'), sites).problems).toHaveLength(0);
  });

  it('every offered break adds a problem and every offered fix removes one, for all six drafts', () => {
    for (const d of drafts) {
      const facts = factsFor(d.siteId);
      const before = checkDraft(d.text, facts, sites).problems.length;
      for (const e of suggestEdits(d.text, facts, sites)) {
        const after = checkDraft(e.text, facts, sites).problems.length;
        if (e.kind === 'fix') expect(after).toBeLessThan(before);
        else expect(after).toBeGreaterThan(before);
      }
    }
  });

  it('offers no fix on edited or own text, where the check may misread what a number counts', () => {
    const facts = factsFor('S3');
    const own = 'Ironwood Milton Yard. No unauthorized entries were reported within target.';
    expect(suggestEdits(own, facts, sites, false).some((e) => e.kind === 'fix')).toBe(false);
    const huge = `Ironwood Milton Yard. Routine median was 0.${'1'.repeat(101)} minutes.`;
    expect(() => suggestEdits(huge, facts, sites)).not.toThrow();
  });

  it('a negative figure is wrong, even when its digits match the log', () => {
    const r = checkDraft('Ironwood Milton Yard. Routine median was -1.7 minutes.', factsFor('S3'), sites);
    expect(r.verdict).toBe('fail');
    expect(r.problems.some((p) => /negative/.test(p.detail))).toBe(true);
    const quoted = checkDraft('Ironwood Milton Yard. Routine median was "-1.7 minutes".', factsFor('S3'), sites);
    expect(quoted.verdict).toBe('fail');
    // A range is not a minus sign.
    const range = checkDraft('Ironwood Milton Yard had 3-camera-offline events.', factsFor('S3'), sites);
    expect(range.problems.some((p) => /negative/.test(p.detail))).toBe(false);
  });

  it('offers no fix when nothing is wrong', () => {
    const text = drafts.find((d) => d.siteId === 'S5')!.text;
    expect(suggestEdits(text, factsFor('S5'), sites).some((e) => e.kind === 'fix')).toBe(false);
  });
});
