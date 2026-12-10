import { EVENT_TYPES, type EventType, type MonitoringEvent } from './types.ts';

/** Splits CSV text into rows. Handles quoted fields with commas, "" escapes and CRLF. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

/**
 * Whole seconds since epoch for a sheet timestamp. All sheet times share one zone, so only differences matter.
 * Kept in whole seconds so a difference is exact; minutes are only made when a value is shown.
 */
export function sheetTimeToSeconds(ts: string): number | null {
  const m = TIMESTAMP.exec(ts);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s) / 1000;
}

export interface RejectedRow {
  line: number;
  eventId: string;
  reason: string;
}

export interface ParsedEvents {
  events: MonitoringEvent[];
  rejected: RejectedRow[];
}

const REQUIRED = ['event_id', 'site_id', 'event_type', 'seen_at', 'reported_at', 'camera', 'agent_id', 'notes'];

/** Parses the monitoring sheet. Rows that can't be measured are kept out and listed with a reason. */
export function parseEvents(text: string): ParsedEvents {
  const [header, ...body] = parseCsvRows(text);
  const missing = REQUIRED.filter((h) => !header?.includes(h));
  if (missing.length) throw new Error(`events.csv is missing columns: ${missing.join(', ')}`);
  const col = (name: string) => header.indexOf(name);

  const events: MonitoringEvent[] = [];
  const rejected: RejectedRow[] = [];
  body.forEach((r, i) => {
    const line = i + 2;
    const get = (name: string) => (r[col(name)] ?? '').trim();
    const eventId = get('event_id');
    const type = get('event_type') as EventType;
    const seen = sheetTimeToSeconds(get('seen_at'));
    const reported = sheetTimeToSeconds(get('reported_at'));
    let reason = '';
    if (!EVENT_TYPES.includes(type)) reason = `unknown event type "${type}"`;
    else if (seen === null) reason = 'seen_at is blank or not a timestamp';
    else if (reported === null) reason = 'reported_at is blank or not a timestamp';
    else if (reported < seen) reason = 'reported_at is earlier than seen_at';
    if (reason) {
      rejected.push({ line, eventId, reason });
      return;
    }
    events.push({
      id: eventId,
      siteId: get('site_id'),
      type,
      seenAt: get('seen_at'),
      reportedAt: get('reported_at'),
      delaySec: (reported as number) - (seen as number),
      camera: get('camera'),
      agentId: get('agent_id'),
      notes: get('notes'),
    });
  });
  return { events, rejected };
}
