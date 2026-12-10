import {
  EVENT_TYPES,
  isSevere,
  type Contract,
  type DateRange,
  type EventType,
  type MonitoringEvent,
} from './types.ts';

/** Median of a list. Even-length lists average the two middle values. Empty list gives null. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Nearest-rank percentile: the smallest value with at least p% of values at or below it.
 * p90 of 10 values is the 9th smallest. Empty list gives null.
 */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[rank - 1];
}

/**
 * num / den to one decimal, halves rounded up, in integer math. The one rounding rule for every shown figure.
 * num and den must be whole numbers, num >= 0 and den > 0. 189 / 60 = 3.15 gives 3.2; floats can give 3.1.
 */
export function ratio1(num: number, den: number): number {
  return Math.floor((20 * num + den) / (2 * den)) / 10;
}

/** Seconds as minutes to one decimal. `sec` is whole, or ends in .5 when it is the median of an even list. */
export const minutes1 = (sec: number): number => ratio1(2 * sec, 120);

/** Share of `part` in `whole` as a percent to one decimal. */
export const percent1 = (part: number, whole: number): number => ratio1(100 * part, whole);

/** A report counts as on time when it lands at or under the target. Targets are whole minutes. */
export const targetFor = (e: MonitoringEvent, c: Contract): number =>
  isSevere(e.type) ? c.severeTargetMinutes : c.routineTargetMinutes;

/** Seconds past the target; zero or less means on time. */
export const secondsOver = (e: MonitoringEvent, c: Contract): number => e.delaySec - 60 * targetFor(e, c);

export const missedTarget = (e: MonitoringEvent, c: Contract): boolean => secondsOver(e, c) > 0;

export const inRange = (e: MonitoringEvent, r: DateRange): boolean => {
  const day = e.seenAt.slice(0, 10);
  return day >= r.start && day <= r.end;
};

export interface ClassStats {
  count: number;
  targetMin: number;
  /** Seconds. Ends in .5 when the list has an even length. */
  medianSec: number | null;
  p90Sec: number | null;
  misses: number;
}

export interface SiteMetrics {
  siteId: string;
  total: number;
  counts: Record<EventType, number>;
  routine: ClassStats;
  severe: ClassStats;
  misses: MonitoringEvent[];
  severeEvents: MonitoringEvent[];
}

/** Share reported within target, 0 to 100 at one decimal. Null when there were no events. */
export const onTimePct = (s: ClassStats): number | null => (s.count ? percent1(s.count - s.misses, s.count) : null);

function classStats(events: MonitoringEvent[], targetMin: number): ClassStats {
  const delays = events.map((e) => e.delaySec);
  return {
    count: events.length,
    targetMin,
    medianSec: median(delays),
    p90Sec: percentile(delays, 90),
    misses: delays.filter((d) => d > 60 * targetMin).length,
  };
}

/** Metrics for one site over a date range. `events` may hold every site; it is filtered here. */
export function siteMetrics(events: MonitoringEvent[], contract: Contract, range: DateRange): SiteMetrics {
  const mine = events.filter((e) => e.siteId === contract.siteId && inRange(e, range));
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  for (const e of mine) counts[e.type]++;
  const severe = mine.filter((e) => isSevere(e.type));
  const routine = mine.filter((e) => !isSevere(e.type));
  return {
    siteId: contract.siteId,
    total: mine.length,
    counts,
    routine: classStats(routine, contract.routineTargetMinutes),
    severe: classStats(severe, contract.severeTargetMinutes),
    misses: mine
      .filter((e) => missedTarget(e, contract))
      .sort((a, b) => secondsOver(b, contract) - secondsOver(a, contract)),
    severeEvents: severe.sort((a, b) => a.seenAt.localeCompare(b.seenAt)),
  };
}
