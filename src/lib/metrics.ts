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

export const round1 = (x: number): number => Math.round(x * 10) / 10;

/** A report counts as on time when it lands at or under the target. */
export const targetFor = (e: MonitoringEvent, c: Contract): number =>
  isSevere(e.type) ? c.severeTargetMinutes : c.routineTargetMinutes;

export const missedTarget = (e: MonitoringEvent, c: Contract): boolean => e.delayMin > targetFor(e, c);

export const inRange = (e: MonitoringEvent, r: DateRange): boolean => {
  const day = e.seenAt.slice(0, 10);
  return day >= r.start && day <= r.end;
};

export interface ClassStats {
  count: number;
  targetMin: number;
  medianMin: number | null;
  p90Min: number | null;
  misses: number;
  /** Share reported within target, 0 to 100. Null when there were no events. */
  onTimePct: number | null;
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

function classStats(events: MonitoringEvent[], targetMin: number): ClassStats {
  const delays = events.map((e) => e.delayMin);
  const misses = delays.filter((d) => d > targetMin).length;
  return {
    count: events.length,
    targetMin,
    medianMin: median(delays),
    p90Min: percentile(delays, 90),
    misses,
    onTimePct: events.length ? (100 * (events.length - misses)) / events.length : null,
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
      .sort((a, b) => b.delayMin - targetFor(b, contract) - (a.delayMin - targetFor(a, contract))),
    severeEvents: severe.sort((a, b) => a.seenAt.localeCompare(b.seenAt)),
  };
}
