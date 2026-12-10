import { minutes1, missedTarget, onTimePct, siteMetrics } from './metrics.ts';
import type { Contract, DateRange, EventType, MonitoringEvent, ZohoAccount } from './types.ts';

/** The facts one weekly summary may state. The model gets exactly this; the check compares against it. */
export interface SummaryFacts {
  client: string;
  site: string;
  week_start: string;
  week_end: string;
  times_are: string;
  events_total: number;
  events_by_type: Record<EventType, number>;
  routine_events: {
    count: number;
    target_minutes: number;
    median_minutes_to_report: number | null;
    p90_minutes_to_report: number | null;
    reported_within_target_pct: number | null;
    missed_target: number;
  };
  severe_events: {
    count: number;
    target_minutes: number;
    missed_target: number;
    list: {
      date: string;
      time_seen: string;
      type: EventType;
      minutes_to_report: number;
      within_target: boolean;
    }[];
  };
}

export function buildSummaryFacts(
  events: MonitoringEvent[],
  contract: Contract,
  account: ZohoAccount,
  week: DateRange,
): SummaryFacts {
  const m = siteMetrics(events, contract, week);
  const r = m.routine;
  const opt = (sec: number | null) => (sec === null ? null : minutes1(sec));
  return {
    client: account.Account_Name,
    site: contract.siteName,
    week_start: week.start,
    week_end: week.end,
    times_are: 'Eastern time',
    events_total: m.total,
    events_by_type: m.counts,
    routine_events: {
      count: r.count,
      target_minutes: r.targetMin,
      median_minutes_to_report: opt(r.medianSec),
      p90_minutes_to_report: opt(r.p90Sec),
      reported_within_target_pct: onTimePct(r),
      missed_target: r.misses,
    },
    severe_events: {
      count: m.severe.count,
      target_minutes: m.severe.targetMin,
      missed_target: m.severe.misses,
      list: m.severeEvents.map((e) => ({
        date: e.seenAt.slice(0, 10),
        time_seen: e.seenAt.slice(11, 16),
        type: e.type,
        minutes_to_report: minutes1(e.delaySec),
        within_target: !missedTarget(e, contract),
      })),
    },
  };
}

/** Where two fact sets differ, one "path: was -> now" line per changed value. Empty when they match. */
export function factChanges(was: unknown, now: unknown, path = ''): string[] {
  if (was && now && typeof was === 'object' && typeof now === 'object') {
    const a = was as Record<string, unknown>;
    const b = now as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) =>
      factChanges(a[k], b[k], path ? `${path}.${k}` : k),
    );
  }
  return JSON.stringify(was) === JSON.stringify(now) ? [] : [`${path}: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`];
}
