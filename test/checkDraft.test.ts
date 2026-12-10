import { describe, expect, it } from 'vitest';
import { checkDraft } from '../src/lib/checkDraft.ts';
import type { SummaryFacts } from '../src/lib/summaryFacts.ts';

const facts: SummaryFacts = {
  client: 'Ironwood Cartage',
  site: 'Ironwood Milton Yard',
  week_start: '2026-11-30',
  week_end: '2026-12-06',
  times_are: 'Eastern time',
  events_total: 249,
  events_by_type: {
    gate_in: 100,
    gate_out: 106,
    seal_check: 38,
    unauthorized_entry: 1,
    safety_incident: 1,
    camera_offline: 3,
  },
  routine_events: {
    count: 247,
    target_minutes: 10,
    median_minutes_to_report: 1.7,
    p90_minutes_to_report: 4.3,
    reported_within_target_pct: 97.6,
    missed_target: 6,
  },
  severe_events: {
    count: 2,
    target_minutes: 3,
    missed_target: 2,
    list: [
      { date: '2026-12-02', time_seen: '01:47', type: 'unauthorized_entry', minutes_to_report: 11.6, within_target: false },
      { date: '2026-12-04', time_seen: '14:05', type: 'safety_incident', minutes_to_report: 4, within_target: false },
    ],
  },
};

const sites = [
  { site: 'Ironwood Milton Yard', client: 'Ironwood Cartage' },
  { site: 'Kestrel Brampton DC', client: 'Kestrel Freight' },
];

const GOOD =
  'Weekly summary for Ironwood Milton Yard, November 30 to December 6, 2026. ' +
  'Our agents logged 249 events: 100 gate-ins, 106 gate-outs, 38 seal checks and 3 camera outages. ' +
  'Routine reports had a median of 1.7 minutes and a p90 of 4.3 minutes against your 10-minute target, ' +
  'with 97.6% reported within target and 6 routine reports late. ' +
  'There were 2 severe events. On Wednesday, December 2 at 1:47 a.m. we saw an unauthorized entry and reported it in 11.6 minutes, ' +
  'outside the 3-minute target. A safety incident on Dec 4 took 4 minutes. Both missed the target.';

const check = (text: string) => checkDraft(text, facts, sites);

describe('checkDraft', () => {
  it('passes a draft whose every figure matches the facts', () => {
    const r = check(GOOD);
    expect(r.problems).toEqual([]);
    expect(r.pass).toBe(true);
    // 249, 100, 106, 38, 3, 1.7, 4.3, 10, 97.6, 6, 2, 11.6, 3, 4. The year sits inside a date claim.
    expect(r.claims.filter((c) => c.kind === 'number').length).toBe(14);
  });

  it('catches a count attached to the wrong event type', () => {
    const r = check(GOOD.replace('38 seal checks', '3 seal checks'));
    expect(r.pass).toBe(false);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0].text).toBe('3');
    expect(r.problems[0].detail).toContain('seal check count = 38');
  });

  it('catches a rounded-the-wrong-way median', () => {
    const r = check(GOOD.replace('median of 1.7 minutes', 'median of 1.2 minutes'));
    expect(r.problems.map((p) => p.detail)).toEqual(['says 1.2 min for median; computed routine median = 1.7 min']);
  });

  it('accepts a figure rounded to fewer decimals', () => {
    expect(check(GOOD.replace('97.6%', '98%').replace('1.7 minutes', '2 minutes')).pass).toBe(true);
  });

  it('accepts a duration written in seconds', () => {
    expect(check(GOOD.replace('median of 1.7 minutes', 'median of 102 seconds')).pass).toBe(true);
  });

  it('catches a date outside the facts and a wrong weekday', () => {
    const r = check(GOOD.replace('Dec 4', 'Dec 5').replace('Wednesday, December 2', 'Tuesday, December 2'));
    expect(r.problems.map((p) => p.text)).toEqual(['Tuesday, December 2', 'Dec 5']);
    expect(r.problems[0].detail).toContain('was a Wednesday');
  });

  it('catches a wrong time of day', () => {
    const r = check(GOOD.replace('1:47 a.m.', '2:47 a.m.'));
    expect(r.problems.map((p) => p.kind)).toEqual(['time']);
  });

  it('catches "no" as a zero claim', () => {
    const r = check(GOOD + ' There were no safety incidents this week.');
    expect(r.problems.map((p) => p.detail)).toEqual(['says 0 for safety incident; computed safety incident count = 1']);
  });

  it('reads number words next to a label', () => {
    expect(check(GOOD.replace('3 camera outages', 'three camera outages')).pass).toBe(true);
    expect(check(GOOD.replace('3 camera outages', 'four camera outages')).pass).toBe(false);
  });

  it('does not read p90 or 24/7 as figures', () => {
    const r = check(GOOD + ' Our team watches the yard 24/7, and our lead reviewed the 90th percentile.');
    expect(r.pass).toBe(true);
    expect(r.notFigures.map((x) => x.text)).toEqual(['p90', '24/7', '90th percentile']);
  });

  it('fails a draft that names another client or misnames its own site', () => {
    const other = check(GOOD.replace('Ironwood Milton Yard', 'Kestrel Brampton DC'));
    expect(other.problems.map((p) => p.detail)).toEqual([
      'never names the site as "Ironwood Milton Yard"',
      "names another client's site (Kestrel Brampton DC)",
    ]);
  });

  it('fails a wrong year', () => {
    expect(check(GOOD.replace('2026', '2025')).pass).toBe(false);
  });

  it('marks an unlabelled number as matched by value only', () => {
    const r = check(GOOD + ' That is 249 in all.');
    const last = r.claims.filter((c) => c.kind === 'number').at(-1);
    expect(last?.ok).toBe(true);
    expect(last?.weak).toBe(true);
  });

  // Phrasings from the first real run of the drafts. The correct ones were wrongly flagged by the
  // first version of this check; the p90 direction tests cover a real mistake in two drafts.
  describe('phrasings from real drafts', () => {
    it('reads "90 percent arrived within X minutes" as the p90', () => {
      const r = check(GOOD.replace('and a p90 of 4.3 minutes', 'and 90 percent arrived within 4.3 minutes'));
      expect(r.pass).toBe(true);
      expect(r.claims.find((c) => c.text === '4.3')?.detail).toContain('routine p90');
    });
    it('passes the p90 stated in the right direction', () => {
      for (const s of [
        ' The slowest 10 percent took 4.3 minutes or more.',
        ' The slowest 10 percent took at least 4.3 minutes.',
        ' 9 in 10 reports arrived within 4.3 minutes.',
        ' 90 percent took 4.3 minutes or less.',
      ]) {
        expect(check(GOOD + s).problems).toEqual([]);
      }
    });
    it('fails the p90 stated backwards, even with the right value', () => {
      for (const s of [
        ' The slowest 10 percent took 4.3 minutes or less.',
        ' The slowest 10 percent arrived within 4.3 minutes.',
        ' 90 percent took 4.3 minutes or more.',
        ' 90 percent took at least 4.3 minutes.',
      ]) {
        const r = check(GOOD + s);
        expect(r.problems).toHaveLength(1);
        expect(r.problems[0].detail).toContain('states the p90 backwards');
      }
    });
    it('still fails a wrong p90 value', () => {
      expect(check(GOOD + ' The slowest 10 percent took 3.9 minutes or more.').pass).toBe(false);
    });
    it('reads a measured time next to the word "target" as the time, not the target', () => {
      const r = check(GOOD + ' The unauthorized entry on December 2 reached you in 11.6 minutes and missed the target.');
      expect(r.pass).toBe(true);
    });
    it('reads "6 of 247 missed it" as misses out of routine events', () => {
      const r = check(GOOD + ' Of routine reports, 6 of 247 missed it.');
      expect(r.pass).toBe(true);
      expect(check(GOOD + ' Of routine reports, 6 of 240 missed it.').pass).toBe(false);
    });
    it('reads "Two events were severe" as a severe count', () => {
      expect(check(GOOD + ' Two events were severe.').pass).toBe(true);
      expect(check(GOOD + ' Three events were severe.').pass).toBe(false);
    });
    it('reads "the target for those is 3 minutes" as the severe target', () => {
      const r = check(GOOD + ' Two events were severe, and the target for those is 3 minutes.');
      expect(r.claims.at(-1)?.detail).toBe('matches severe target (3 min)');
    });
  });

  // Every number ends up checked against a fact or listed as not checked, with its sentence.
  // A draft with a not-checked number and no mismatch gets "review", never a clean pass.
  describe('no number is skipped without a trace', () => {
    const unchecked = (extra: string) => {
      const r = check(GOOD + extra);
      expect(r.problems).toEqual([]);
      expect(r.verdict).toBe('review');
      expect(r.pass).toBe(false);
      return r.unchecked.map((u) => [u.text, u.why, u.sentence]);
    };

    it('checks a bare class count in a sentence about misses ("two routine and two severe")', () => {
      const s = ' In total, eight reports missed their targets, six routine and two severe.';
      expect(check(GOOD + s).pass).toBe(true);
      const r = check(GOOD + s.replace('six routine', 'nine routine'));
      expect(r.problems.map((p) => p.detail)).toEqual([
        'says 9 for missed; computed routine reports that missed target = 6',
      ]);
      expect(check(GOOD + ' The 249 events were 247 routine and 2 severe.').pass).toBe(true);
    });

    it('lists a number word with no label', () => {
      expect(unchecked(' One did not.')).toEqual([
        ['One', "no label next to it, so the check can't tell what it counts", 'One did not.'],
      ]);
    });

    it('lists "one of the cameras" as part of a group, not a camera count', () => {
      expect(unchecked(' One of the cameras went offline twice.').map((u) => u[0])).toEqual(['One', 'twice']);
      expect(unchecked(' 2 of our cameras were down.')[0][1]).toBe("counts part of a group, which the facts don't break down");
    });

    it('lists IDs', () => {
      expect(unchecked(' The intrusion is ticket EV-01943.')).toEqual([
        ['EV-01943', 'an ID or code; the facts hold none', 'The intrusion is ticket EV-01943.'],
      ]);
    });

    it('lists ordinals, in words or digits', () => {
      expect(unchecked(' It was the second safety incident, and the 3rd this month.').map((u) => [u[0], u[1]])).toEqual([
        ['second', 'an ordinal; the facts hold no rankings'],
        ['3rd', 'an ordinal; the facts hold no rankings'],
      ]);
    });

    it('lists number words it has no value for', () => {
      expect(unchecked(' Thirty trucks were turned away.').map((u) => u[0])).toEqual(['Thirty']);
    });

    it('checks digits inside dates and times as dates and times', () => {
      const r = check(GOOD);
      expect(r.claims.filter((c) => c.kind === 'date' || c.kind === 'time').map((c) => c.text)).toEqual([
        'November 30',
        'December 6, 2026',
        'Wednesday, December 2',
        '1:47 a.m.',
        'Dec 4',
      ]);
      expect(r.unchecked).toEqual([]);
    });

    it('reads "the one on" as a pronoun and "no more than" as plain words', () => {
      const r = check(GOOD + ' The one on December 2 took no more than 11.6 minutes.');
      expect(r.pass).toBe(true);
      expect(r.notFigures.at(-1)).toMatchObject({ text: 'one', why: 'a pronoun ("the one on December 2"), not a count' });
      expect(check(GOOD + ' The one severe event on December 2 was late.').verdict).toBe('fail');
    });

    it('fails, not reviews, when there is a mismatch too', () => {
      expect(check(GOOD.replace('38 seal checks', '3 seal checks') + ' One did not.').verdict).toBe('fail');
    });
  });

  describe('severe events are pinned by their date and type', () => {
    it('catches an event type moved to the wrong day', () => {
      const r = check(GOOD.replace('A safety incident on Dec 4', 'A safety incident on Dec 2'));
      expect(r.problems.map((p) => p.detail)).toContain('no safety incident on 2026-12-02 (that day had: unauthorized entry)');
    });
    it('catches a time to report given to the wrong event', () => {
      const r = check(GOOD.replace('took 4 minutes', 'took 11.6 minutes'));
      expect(r.problems.map((p) => p.detail)).toEqual([
        'says 11.6 min for event; computed safety incident on 2026-12-04, minutes to report = 4 min',
      ]);
    });
    it('does not apply the type check to the week range', () => {
      expect(check(GOOD + ' From November 30 to December 6 there was 1 unauthorized entry.').pass).toBe(true);
    });
  });
});

