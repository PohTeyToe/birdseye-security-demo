import { describe, expect, it } from 'vitest';
import { parseCsvRows, parseEvents } from '../src/lib/csv.ts';
import { median, minutes1, onTimePct, percent1, percentile, ratio1, siteMetrics } from '../src/lib/metrics.ts';
import type { Contract } from '../src/lib/types.ts';

describe('median', () => {
  it('takes the middle value of an odd list', () => expect(median([5, 1, 3])).toBe(3));
  it('averages the two middle values of an even list', () => expect(median([4, 1, 3, 2])).toBe(2.5));
  it('returns null for no values', () => expect(median([])).toBeNull());
});

describe('percentile (nearest rank)', () => {
  const ten = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
  it('p90 of 1..10 is 9', () => expect(percentile(ten, 90)).toBe(9));
  it('p90 of 11 values is the 10th smallest', () => expect(percentile([...ten, 11], 90)).toBe(10));
  it('p90 of one value is that value', () => expect(percentile([4.2], 90)).toBe(4.2));
  it('p100 is the max and p0 the min', () => {
    expect(percentile(ten, 100)).toBe(10);
    expect(percentile(ten, 0)).toBe(1);
  });
});

describe('one rounding rule: one decimal, halves up, integer math', () => {
  it('rounds exact halves up', () => {
    expect(ratio1(189, 60)).toBe(3.2); // 3.15
    expect(ratio1(171, 60)).toBe(2.9); // 2.85
    expect(ratio1(183, 60)).toBe(3.1); // 3.05
  });
  it('rounds everything else to the nearest tenth', () => {
    expect(ratio1(188, 60)).toBe(3.1); // 3.133
    expect(ratio1(190, 60)).toBe(3.2); // 3.167
    expect(ratio1(0, 60)).toBe(0);
  });
  it('turns seconds into minutes, including a half-second median', () => {
    expect(minutes1(189)).toBe(3.2);
    expect(minutes1(171)).toBe(2.9);
    expect(minutes1(median([180, 189]) as number)).toBe(3.1); // 184.5 s = 3.075 min
    expect(minutes1(median([186, 192]) as number)).toBe(3.2); // 189 s
  });
  it('rounds a p90 of 189 s to 3.2 min', () => {
    const delays = [60, 70, 80, 90, 100, 110, 120, 130, 189, 400];
    expect(percentile(delays, 90)).toBe(189);
    expect(minutes1(percentile(delays, 90) as number)).toBe(3.2);
  });
  it('rounds percents the same way', () => {
    expect(percent1(403, 404)).toBe(99.8); // 99.75
    expect(percent1(1, 16)).toBe(6.3); // 6.25
    expect(percent1(6, 247)).toBe(2.4);
  });
});

describe('CSV parsing', () => {
  it('keeps commas and quotes inside quoted fields', () => {
    expect(parseCsvRows('a,b\r\n"x, y","say ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
  });

  const header = 'event_id,site_id,event_type,seen_at,reported_at,camera,agent_id,notes';
  it('measures whole seconds from seen to reported, across midnight', () => {
    const { events } = parseEvents(`${header}\nEV-1,S1,gate_in,2026-11-30 23:59:00,2026-12-01 00:01:30,CAM,AG,\n`);
    expect(events[0].delaySec).toBe(150);
  });
  // Subtracting fractional epoch minutes gave 3.149999998 and 2.849999997 here, which rounded down.
  it('measures EV-01943 (189 s) and EV-01863 (171 s) exactly', () => {
    const { events } = parseEvents(
      [
        header,
        'EV-01943,S1,seal_check,2026-11-30 08:33:20,2026-11-30 08:36:29,CAM,AG,',
        'EV-01863,S2,unauthorized_entry,2026-11-30 02:28:44,2026-11-30 02:31:35,CAM,AG,',
      ].join('\n'),
    );
    expect(events.map((e) => e.delaySec)).toEqual([189, 171]);
    expect(events.map((e) => minutes1(e.delaySec))).toEqual([3.2, 2.9]);
  });
  it('skips rows it cannot measure and says why', () => {
    const { events, rejected } = parseEvents(
      [
        header,
        'EV-1,S1,gate_in,2026-11-30 10:00:00,,CAM,AG,',
        'EV-2,S1,gate_in,2026-11-30 10:00:00,2026-11-30 09:00:00,CAM,AG,',
        'EV-3,S1,forklift,2026-11-30 10:00:00,2026-11-30 10:01:00,CAM,AG,',
        'EV-4,S1,gate_out,2026-11-30 10:00:00,2026-11-30 10:01:00,CAM,AG,',
      ].join('\n'),
    );
    expect(events.map((e) => e.id)).toEqual(['EV-4']);
    expect(rejected.map((r) => [r.line, r.reason])).toEqual([
      [2, 'reported_at is blank or not a timestamp'],
      [3, 'reported_at is earlier than seen_at'],
      [4, 'unknown event type "forklift"'],
    ]);
  });
  it('refuses a sheet with a missing column', () => {
    expect(() => parseEvents('event_id,site_id\nEV-1,S1\n')).toThrow(/missing columns/);
  });
});

describe('siteMetrics', () => {
  const contract: Contract = {
    siteId: 'S1',
    siteName: 'Test Yard',
    city: 'Mississauga',
    zohoAccountId: '1',
    severeTargetMinutes: 3,
    routineTargetMinutes: 10,
    summaryCadence: 'weekly',
  };
  const row = (id: string, site: string, type: string, day: string, delaySec: number) => {
    const seen = `2026-12-${day} 08:00:00`;
    const r = new Date(Date.UTC(2026, 11, Number(day), 8, 0, delaySec));
    const rep = `2026-12-${day} ${String(r.getUTCHours()).padStart(2, '0')}:${String(r.getUTCMinutes()).padStart(2, '0')}:${String(r.getUTCSeconds()).padStart(2, '0')}`;
    return `${id},${site},${type},${seen},${rep},CAM,AG,`;
  };
  const csv = [
    'event_id,site_id,event_type,seen_at,reported_at,camera,agent_id,notes',
    row('E1', 'S1', 'gate_in', '01', 60), // 1 min
    row('E2', 'S1', 'gate_out', '01', 120), // 2 min
    row('E3', 'S1', 'seal_check', '02', 600), // 10 min: exactly on target, counts as on time
    row('E4', 'S1', 'camera_offline', '02', 660), // 11 min: miss
    row('E5', 'S1', 'safety_incident', '03', 150), // 2.5 min
    row('E6', 'S1', 'unauthorized_entry', '03', 300), // 5 min: 2 over a 3 min target
    row('E7', 'S2', 'gate_in', '01', 9999), // other site
    row('E8', 'S1', 'gate_in', '09', 9999), // outside range
  ].join('\n');
  const m = siteMetrics(parseEvents(csv).events, contract, { start: '2026-12-01', end: '2026-12-07' });

  it('counts only this site and range, by type', () => {
    expect(m.total).toBe(6);
    expect(m.counts).toEqual({
      gate_in: 1, gate_out: 1, seal_check: 1, unauthorized_entry: 1, safety_incident: 1, camera_offline: 1,
    });
  });
  it('splits routine and severe with their own targets', () => {
    expect(m.routine).toEqual({ count: 4, targetMin: 10, medianSec: 360, p90Sec: 660, misses: 1 });
    expect(m.severe).toEqual({ count: 2, targetMin: 3, medianSec: 225, p90Sec: 300, misses: 1 });
    expect([onTimePct(m.routine), onTimePct(m.severe)]).toEqual([75, 50]);
  });
  it('lists misses by minutes over their own target, worst first', () => {
    expect(m.misses.map((e) => e.id)).toEqual(['E6', 'E4']);
  });
});
