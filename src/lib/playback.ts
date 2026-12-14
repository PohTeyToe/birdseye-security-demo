import { sheetTimeToSeconds } from './csv.ts';
import { median, missedTarget, percentile } from './metrics.ts';
import { isSevere, type Contract, type DateRange, type MonitoringEvent } from './types.ts';

/** One event on the week's clock, with the sheet times as whole seconds. */
export interface TimedEvent {
  e: MonitoringEvent;
  seen: number;
  reported: number;
  severe: boolean;
  late: boolean;
}

export interface Week {
  /** First second of the first day. */
  start: number;
  /** First second after the last day. */
  end: number;
  /** When the week's last report landed. Can be just after `end`, for events seen late on the last day. */
  last: number;
  /** Events seen in the week, in the order they were seen. */
  events: TimedEvent[];
  /** The same events in the order they were reported. A report time is only known once it lands. */
  byReported: TimedEvent[];
}

/** The week's events on one clock. Contracts decide which reports were late. */
export function buildWeek(events: MonitoringEvent[], contracts: Contract[], range: DateRange): Week {
  const start = sheetTimeToSeconds(`${range.start} 00:00:00`) as number;
  const end = (sheetTimeToSeconds(`${range.end} 00:00:00`) as number) + 86400;
  const byId = new Map(contracts.map((c) => [c.siteId, c]));
  const timed = events
    .map((e) => {
      const seen = sheetTimeToSeconds(e.seenAt) as number;
      const c = byId.get(e.siteId);
      return { e, seen, reported: seen + e.delaySec, severe: isSevere(e.type), late: c ? missedTarget(e, c) : false };
    })
    .filter((t) => t.seen >= start && t.seen < end)
    .sort((a, b) => a.seen - b.seen || a.e.id.localeCompare(b.e.id));
  const byReported = [...timed].sort((a, b) => a.reported - b.reported || a.e.id.localeCompare(b.e.id));
  const last = Math.max(end, ...timed.map((x) => x.reported));
  return { start, end, last, events: timed, byReported };
}

/** How many items have `key` at or before `t`, in a list sorted by `key`. Binary search, so scrubbing stays cheap. */
function countBy(list: TimedEvent[], key: 'seen' | 'reported', t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][key] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** How many of the week's events were seen at or before `t`. */
export const seenBy = (week: Week, t: number): number => countBy(week.events, 'seen', t);

/** How many of the week's events had been reported at or before `t` (a prefix of `week.byReported`). */
export const reportedBy = (week: Week, t: number): number => countBy(week.byReported, 'reported', t);

export interface LiveSite {
  events: number;
  severe: number;
  late: number;
}

/** Per-site counts by `t`: events and severe events once seen, late reports once reported. */
export function liveCounts(week: Week, t: number): Map<string, LiveSite> {
  const out = new Map<string, LiveSite>();
  const get = (id: string) => {
    let s = out.get(id);
    if (!s) out.set(id, (s = { events: 0, severe: 0, late: 0 }));
    return s;
  };
  for (let i = 0, n = seenBy(week, t); i < n; i++) {
    const { e, severe } = week.events[i];
    const s = get(e.siteId);
    s.events++;
    if (severe) s.severe++;
  }
  for (let i = 0, n = reportedBy(week, t); i < n; i++) {
    const x = week.byReported[i];
    if (x.late) get(x.e.siteId).late++;
  }
  return out;
}

export interface Spread {
  /** Report times in seconds, routine events of one site reported by `t`. */
  delays: number[];
  medianSec: number | null;
  p90Sec: number | null;
}

/**
 * Routine report times for one site, counting reports that had landed by `t`.
 * After the last report lands this equals the weekly facts.
 */
export function routineSpread(week: Week, siteId: string, t: number): Spread {
  const n = reportedBy(week, t);
  const delays: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = week.byReported[i];
    if (x.e.siteId === siteId && !x.severe) delays.push(x.e.delaySec);
  }
  return { delays, medianSec: median(delays), p90Sec: percentile(delays, 90) };
}

/** Counts per bin of `binSec`, with everything at or past `maxSec` in the last bin. */
export function histogram(delays: number[], binSec: number, maxSec: number): number[] {
  const bins = new Array(Math.ceil(maxSec / binSec)).fill(0);
  for (const d of delays) bins[Math.min(bins.length - 1, Math.floor(d / binSec))]++;
  return bins;
}
