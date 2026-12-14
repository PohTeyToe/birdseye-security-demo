import { percent1 } from './metrics.ts';
import type { SummaryFacts } from './summaryFacts.ts';
import { EVENT_LABELS, type EventType } from './types.ts';

/**
 * Checks an AI-drafted summary against the computed facts it was given.
 * Every number, date, time of day and site name in the text is pulled out and matched.
 * Numbers are matched to the metric their sentence names (a median against the median,
 * a seal check count against seal checks), not just to any fact with the same value.
 * A number the check can't tie to a fact is listed as not checked, with its sentence.
 * A final sweep makes sure no number is left out of both lists.
 * Verdict: "fail" if any claim is wrong, "review" if none is wrong but some number was
 * not checked, "pass" only when every number was checked and matched.
 */

export type ClaimKind = 'number' | 'date' | 'time' | 'site';

export interface Claim {
  kind: ClaimKind;
  text: string;
  start: number;
  end: number;
  ok: boolean;
  /** Matched on value alone because no label word sat next to the number. */
  weak?: boolean;
  detail: string;
  /** For a wrong number with exactly one fact it could mean: that fact's value. */
  expected?: number;
}

/** A number the check did not compare to a fact, and why. */
export interface Skip {
  text: string;
  start: number;
  end: number;
  sentence: string;
  why: string;
}

export type Verdict = 'pass' | 'review' | 'fail';

export interface CheckResult {
  verdict: Verdict;
  /** True only for a clean pass: no mismatch and nothing left unchecked. */
  pass: boolean;
  claims: Claim[];
  problems: Claim[];
  /** Numbers that may state a figure but could not be tied to one. A person reads these. */
  unchecked: Skip[];
  /** Numbers that state no figure of their own: 24/7, the p90's name, "the one" as a pronoun. */
  notFigures: Skip[];
}

export interface SiteName {
  site: string;
  client: string;
}

type Unit = 'count' | 'minutes' | 'percent';

interface Fact {
  label: string;
  value: number;
  unit: Unit;
  tags: string[];
}


// ---------- Vocabulary ----------

const MISSED_RE = /\bmiss|\blate\b|(?:outside|over|past) (?:the |its |their )?target|exceed/;

/** Count labels. Specific ones win over generic ones; within each list the earliest match wins. */
const SPECIFIC_COUNT_WORDS: [string, RegExp][] = [
  ['gate_in', /\bgate[- ]?ins?\b|\barrivals?\b|\binbound\b|\bcheck-?ins?\b/],
  ['gate_out', /\bgate[- ]?outs?\b|\bdepartures?\b|\boutbound\b|\bcheck-?outs?\b|\bexits?\b/],
  ['seal_check', /\bseal/],
  ['unauthorized_entry', /unauthori[sz]ed|intrusions?\b|trespass/],
  ['safety_incident', /\bsafety\b/],
  ['camera_offline', /\bcameras?\b|\boffline\b|\boutages?\b/],
  ['gate_total', /\bgate (?:movements?|events?|transactions?|activity|crossings?)\b|\btruck movements?\b/],
  ['missed', MISSED_RE],
  ['day', /\bdays?\b/],
];
/** Checked in order: "six events were severe" is a severe count, not a total. */
const GENERIC_COUNT_WORDS: [string, RegExp][] = [
  ['severe', /\bsevere|\bcritical|high[- ]priority|\bserious|\bincidents?\b/],
  ['total', /\bevents?\b|\bactivit|\btotal\b|\breports?\b/],
];

const CLASS_WORDS: [string, RegExp][] = [
  ['severe', /\bsevere|unauthori[sz]ed|\bsafety\b|intrusion|\bcritical/],
  ['routine', /\broutine|\bgate\b|\bseal|\bstandard|\bcamera/],
];
const SEVERE_TYPE_WORDS: [EventType, RegExp][] = [
  ['unauthorized_entry', /unauthori[sz]ed|intrusion|trespass/g],
  ['safety_incident', /\bsafety\b/g],
];

/** Ways a draft describes the p90 without saying "p90". */
const P90_PHRASES = [
  /\bp90\b/g,
  /\b90th percentile\b/g,
  /\b(?:9|nine) (?:in|out of) (?:10|ten)\b/g,
  /\b90 ?(?:percent|%)(?= (?:of [a-z ]{1,30}?)?(?:arrived|were|was|reached|took|came|landed|got|within|in under))/g,
  /\bslowest (?:10 ?(?:percent|%)|tenth)/g,
];
const P90_WORDS = /\bp90\b|90th percentile|\b(?:9|nine) (?:in|out of) (?:10|ten)\b|\b90 ?(?:percent|%)|\bslowest\b/;

/**
 * The p90 is an upper bound for the fastest 90% and a lower bound for the slowest 10%.
 * "90 percent arrived within X" and "the slowest 10 percent took X or more" are right;
 * "the slowest 10 percent took X or less" and "90 percent took X or more" are backwards.
 */
const P90_FAST_SUBJECT = /\b(?:9|nine) (?:in|out of) (?:10|ten)\b|\b90 ?(?:percent|%)/;
const P90_SLOW_SUBJECT = /\bslowest (?:10 ?(?:percent|%)|tenth)/;
const UPPER_BEFORE = /\b(?:within|under|in under|at most|no more than|up to|less than)\s*$/;
const LOWER_BEFORE = /\b(?:at least|over|more than|longer than|no less than)\s*$/;
const UPPER_AFTER = /^\s*-?\s*(?:minutes?|mins?)\s+or\s+(?:less|fewer|faster|under|sooner)\b/;
const LOWER_AFTER = /^\s*-?\s*(?:minutes?|mins?)\s+or\s+(?:more|longer|over|slower)\b/;

/** Returns a reason when a p90 sentence states the bound in the wrong direction. */
function p90DirectionError(back: string, fwd: string): string | undefined {
  const upper = UPPER_BEFORE.test(back) || UPPER_AFTER.test(fwd);
  const lower = LOWER_BEFORE.test(back) || LOWER_AFTER.test(fwd);
  if (P90_SLOW_SUBJECT.test(back) && upper && !lower) {
    return 'states the p90 backwards: the slowest 10% took this long or longer, not this long or less';
  }
  if (P90_FAST_SUBJECT.test(back) && lower && !upper) {
    return 'states the p90 backwards: 90% took this long or less, not this long or more';
  }
  return undefined;
}

const WORD_NUMBERS: Record<string, number> = {
  no: 0, none: 0, zero: 0, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_RE =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
/**
 * What counts as a number: any run of digits, and any number word. "no" and "single" are left out
 * here because they are numbers only when a count label follows them, which step 5 decides.
 */
const ORDINAL_WORD =
  '(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|(?:thir|four|fif|six|seven|eigh|nine)teenth|twentieth)';
const ANY_NUMBER = new RegExp(
  `\\d+(?:[.,:/]\\d+)*(?:st|nd|rd|th)?|\\b(?:${Object.keys(WORD_NUMBERS)
    .filter((w) => w !== 'no' && w !== 'single')
    .join('|')}|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|half|once|twice|${ORDINAL_WORD})\\b`,
  'g',
);
const ORDINAL = new RegExp(`^(?:\\d+(?:st|nd|rd|th)|${ORDINAL_WORD})$`);

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_RE = '(?:(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\\.?,?\\s+(?:the\\s+)?)?';

// ---------- Facts ----------

function buildFacts(f: SummaryFacts): Fact[] {
  const facts: Fact[] = [];
  const add = (label: string, value: number | null, unit: Unit, tags: string[]) => {
    if (value !== null) facts.push({ label, value, unit, tags });
  };
  const r = f.routine_events;
  const s = f.severe_events;
  add('total events', f.events_total, 'count', ['total']);
  for (const [type, n] of Object.entries(f.events_by_type) as [EventType, number][]) {
    add(`${EVENT_LABELS[type].toLowerCase()} count`, n, 'count', [type]);
  }
  add('gate in + gate out', f.events_by_type.gate_in + f.events_by_type.gate_out, 'count', ['gate_total']);
  add('routine events', r.count, 'count', ['routine', 'total']);
  add('severe events', s.count, 'count', ['severe']);
  add('routine reports that missed target', r.missed_target, 'count', ['missed', 'routine']);
  add('severe reports that missed target', s.missed_target, 'count', ['missed', 'severe']);
  add('all reports that missed target', r.missed_target + s.missed_target, 'count', ['missed']);
  add('days in the week', 7, 'count', ['day']);

  add('routine target', r.target_minutes, 'minutes', ['target', 'routine']);
  add('routine median', r.median_minutes_to_report, 'minutes', ['median', 'routine']);
  add('routine p90', r.p90_minutes_to_report, 'minutes', ['p90', 'routine']);
  add('severe target', s.target_minutes, 'minutes', ['target', 'severe']);
  for (const e of s.list) {
    add(`${EVENT_LABELS[e.type].toLowerCase()} on ${e.date}, minutes to report`, e.minutes_to_report, 'minutes', [
      'event',
      e.type,
      `date:${e.date}`,
    ]);
  }

  add('routine reported within target', r.reported_within_target_pct, 'percent', ['within']);
  if (r.count) add('routine missed target', percent1(r.missed_target, r.count), 'percent', ['missed']);
  return facts;
}

// ---------- Helpers ----------

const decimals = (s: string) => (s.includes('.') ? s.split('.')[1].length : 0);
/** Facts are already at one decimal, so x * 10 ** d is exact for d <= 1 and halves round up, as in ratio1. */
const roundTo = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** A stated value matches when it equals the fact, or the fact rounded to the same number of decimals. */
function sameValue(stated: number, statedText: string, fact: number): boolean {
  return Math.abs(stated - fact) < 1e-9 || Math.abs(stated - roundTo(fact, decimals(statedText))) < 1e-9;
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const weekdayOf = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Earliest match position of each labelled regex in `s`; returns the label of the earliest. */
function earliest(list: [string, RegExp][], s: string): string | undefined {
  let best: { tag: string; at: number } | undefined;
  for (const [tag, re] of list) {
    const at = s.search(re);
    if (at !== -1 && (!best || at < best.at)) best = { tag, at };
  }
  return best?.tag;
}

function firstInOrder(list: [string, RegExp][], s: string): string | undefined {
  return list.find(([, re]) => re.test(s))?.[0];
}

/** "severe" or "routine": the class word closest before position i in [from, to), else the first one after. */
function classNear(lower: string, from: number, to: number, i: number): string | undefined {
  const found: { tag: string; at: number }[] = [];
  for (const [tag, re] of CLASS_WORDS) {
    for (const m of lower.slice(from, to).matchAll(new RegExp(re.source, 'g'))) found.push({ tag, at: from + m.index });
  }
  const before = found.filter((f) => f.at < i).sort((a, b) => b.at - a.at)[0];
  const after = found.filter((f) => f.at > i).sort((a, b) => a.at - b.at)[0];
  return (before ?? after)?.tag;
}

// ---------- The check ----------

export function checkDraft(text: string, facts: SummaryFacts, allSites: SiteName[]): CheckResult {
  const lower = text.toLowerCase().replace(/[‘’]/g, "'");
  const chars = lower.split('');
  const mask = (s: number, e: number) => {
    for (let i = s; i < e; i++) chars[i] = '_';
  };
  const masked = () => chars.join('');
  const claims: Claim[] = [];
  const claim = (kind: ClaimKind, start: number, end: number, ok: boolean, detail: string, weak = false, expected?: number) =>
    claims.push({
      kind, text: text.slice(start, end), start, end, ok, detail,
      ...(weak ? { weak } : {}),
      ...(expected !== undefined ? { expected } : {}),
    });

  const year = Number(facts.week_start.slice(0, 4));
  const severe = facts.severe_events.list;
  const severeDates = new Set(severe.map((e) => e.date));
  const allowedDates = new Set([facts.week_start, facts.week_end, ...severeDates]);

  // Sentence bounds, so an event's date, type and time are read together.
  const sentenceOf = (i: number) => {
    const start = Math.max(...['.', ';', '!', '?', '\n'].map((p) => lower.lastIndexOf(p, i - 1))) + 1;
    const ends = ['. ', '.\n', ';', '!', '?', '\n'].map((p) => lower.indexOf(p, i)).filter((x) => x !== -1);
    return { start, end: ends.length ? Math.min(...ends) : lower.length };
  };
  /** The severe event type named closest to position i in its sentence, if any. */
  const typeNear = (i: number): EventType | undefined => {
    const { start, end } = sentenceOf(i);
    let best: { type: EventType; dist: number } | undefined;
    for (const [type, re] of SEVERE_TYPE_WORDS) {
      for (const m of lower.slice(start, end).matchAll(re)) {
        const dist = Math.abs(start + m.index - i);
        if (!best || dist < best.dist) best = { type, dist };
      }
    }
    return best?.type;
  };
  const unchecked: Skip[] = [];
  const notFigures: Skip[] = [];
  const skip = (list: Skip[], start: number, end: number, why: string) => {
    const s = sentenceOf(start);
    list.push({ text: text.slice(start, end), start, end, sentence: text.slice(s.start, s.end + 1).trim(), why });
  };
  const dateClaims: { iso: string; start: number }[] = [];
  /** The last date written before position i in the same sentence. */
  const dateBefore = (i: number) => {
    const { start } = sentenceOf(i);
    return dateClaims.filter((d) => d.start >= start && d.start < i).at(-1)?.iso;
  };

  // 1. Site names: the draft must name its own site exactly and no other client's site.
  const own = allSites.find((s) => s.site === facts.site);
  const at = lower.indexOf(facts.site.toLowerCase());
  claims.push({
    kind: 'site',
    text: facts.site,
    start: at,
    end: at === -1 ? -1 : at + facts.site.length,
    ok: at !== -1,
    detail: at !== -1 ? 'names its own site exactly' : `never names the site as "${facts.site}"`,
  });
  for (const s of allSites) {
    if (s === own) continue;
    for (const w of [s.site, s.client, s.client.split(' ')[0]]) {
      const m = new RegExp(`\\b${escapeRe(w.toLowerCase())}\\b`).exec(lower);
      if (m) {
        claim('site', m.index, m.index + w.length, false, `names another client's site (${s.site})`);
        break;
      }
    }
  }

  // 2. Phrases that hold digits but state no figure, and IDs, which the facts don't hold.
  for (const [re, why] of [[/24\/7/g, 'means always'], ...P90_PHRASES.map((r) => [r, 'names the p90; the value after it is checked'])] as [RegExp, string][]) {
    for (const m of lower.matchAll(re)) {
      mask(m.index, m.index + m[0].length);
      skip(notFigures, m.index, m.index + m[0].length, why);
    }
  }
  for (const m of masked().matchAll(/\b[a-z]+-?\d[\w-]*/g)) {
    mask(m.index, m.index + m[0].length);
    skip(unchecked, m.index, m.index + m[0].length, 'an ID or code; the facts hold none');
  }

  // 3. Dates. Collected first, then judged, so a sentence's other dates are known.
  const found: { start: number; end: number; iso: string | null; weekday?: string; why?: string }[] = [];
  const dateClaim = (start: number, end: number, iso: string | null, weekday?: string, why?: string) => {
    mask(start, end);
    found.push({ start, end, iso, weekday, why });
    if (iso) dateClaims.push({ iso, start });
  };
  const badYear = (y?: string) => (y && Number(y) !== year ? `year ${y} is not ${year}` : undefined);
  const monthNum = (mon: string) => MONTHS[mon.replace('.', '').slice(0, 3)];

  const monthFirst = new RegExp(
    `\\b${WEEKDAY_RE}${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*(?:-|–|to|through)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:minutes?|mins?|:|[ap]\\.?m)))?(?:,?\\s+(\\d{4}))?`,
    'g',
  );
  for (const m of lower.matchAll(monthFirst)) {
    const [whole, wd, mon, d1, d2, y] = m;
    const why = badYear(y);
    const iso = (d: string) => (why ? null : isoDate(year, monthNum(mon), Number(d)));
    if (d2) {
      // "Dec 1-6": check each end on its own.
      const split = m.index + whole.indexOf(d1, (wd ?? '').length) + d1.length;
      dateClaim(m.index, split, iso(d1), wd, why);
      dateClaim(split, m.index + whole.length, iso(d2), undefined, why);
    } else {
      dateClaim(m.index, m.index + whole.length, iso(d1), wd, why);
    }
  }
  const dayFirst = new RegExp(`\\b${WEEKDAY_RE}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}(?:,?\\s+(\\d{4}))?`, 'g');
  for (const m of masked().matchAll(dayFirst)) {
    const [whole, wd, d, mon, y] = m;
    const why = badYear(y);
    dateClaim(m.index, m.index + whole.length, why ? null : isoDate(year, monthNum(mon), Number(d)), wd, why);
  }
  for (const m of masked().matchAll(new RegExp(`\\b${WEEKDAY_RE}(\\d{4})-(\\d{2})-(\\d{2})\\b`, 'g'))) {
    const [whole, wd, y, mo, d] = m;
    dateClaim(m.index, m.index + whole.length, isoDate(Number(y), Number(mo), Number(d)), wd);
  }
  for (const m of masked().matchAll(new RegExp(`\\b${WEEKDAY_RE}(\\d{1,2})\\/(\\d{1,2})\\b(?!\\/)`, 'g'))) {
    const [whole, wd, mo, d] = m;
    dateClaim(m.index, m.index + whole.length, isoDate(year, Number(mo), Number(d)), wd);
  }
  dateClaims.sort((a, b) => a.start - b.start);
  for (const { start, end, iso, weekday, why } of found) {
    if (iso === null) {
      claim('date', start, end, false, why ?? 'not a date');
      continue;
    }
    if (!allowedDates.has(iso)) {
      claim('date', start, end, false, `${iso} is not the week start, week end or a severe event date`);
      continue;
    }
    if (weekday && !weekdayOf(iso).startsWith(weekday.slice(0, 3))) {
      claim('date', start, end, false, `${iso} was a ${cap(weekdayOf(iso))}, not the weekday written`);
      continue;
    }
    // A date next to a severe event type must be a day that type happened.
    // The week's own range ("November 30 to December 6") is exempt.
    const s = sentenceOf(start);
    const inSentence = new Set(dateClaims.filter((d) => d.start >= s.start && d.start < s.end).map((d) => d.iso));
    const weekRange = inSentence.has(facts.week_start) && inSentence.has(facts.week_end) &&
      (iso === facts.week_start || iso === facts.week_end);
    const type = weekRange ? undefined : typeNear(start);
    if (type && !severe.some((e) => e.date === iso && e.type === type)) {
      const actual = severe.filter((e) => e.date === iso).map((e) => EVENT_LABELS[e.type].toLowerCase());
      claim('date', start, end, false, `no ${EVENT_LABELS[type].toLowerCase()} on ${iso} (that day had: ${actual.join(', ') || 'no severe event'})`);
      continue;
    }
    claim('date', start, end, true, type ? `${EVENT_LABELS[type].toLowerCase()} on this date` : 'date is in the facts');
  }

  // 4. Times of day. Must be when a severe event was seen; if the sentence names a date or type, that event.
  for (const m of masked().matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?|\b(\d{1,2}):(\d{2})\b/g)) {
    let h = Number(m[1] ?? m[4]);
    const min = m[2] ?? m[5];
    if (m[3] === 'p' && h < 12) h += 12;
    if (m[3] === 'a' && h === 12) h = 0;
    const start = m.index;
    const end = start + m[0].length;
    mask(start, end);
    const date = dateBefore(start);
    const type = typeNear(start);
    const pool = severe.filter((e) => (!date || e.date === date) && (!type || e.type === type));
    const hit = pool.find((e) => (min === undefined ? Number(e.time_seen.slice(0, 2)) === h : e.time_seen === `${pad(h)}:${min}`));
    const which = [type && EVENT_LABELS[type].toLowerCase(), date && `on ${date}`].filter(Boolean).join(' ') || 'severe event';
    claim(
      'time',
      start,
      end,
      Boolean(hit),
      hit
        ? `matches the ${EVENT_LABELS[hit.type].toLowerCase()} seen ${hit.date} ${hit.time_seen}`
        : `no ${which} seen at that time (facts: ${pool.map((e) => `${e.date} ${e.time_seen}`).join(', ') || 'none'})`,
    );
  }

  // 5. Numbers, in digits or words.
  const allFacts = buildFacts(facts);
  const text2 = masked();
  const tokens = [
    ...text2.matchAll(
      new RegExp(
        `(?<![\\w.,])(\\d+(?:,\\d{3})*(?:\\.\\d+)?)(?![\\w])(\\s*%|\\s+percent\\b)?|\\b(?:a\\s+)?(${Object.keys(WORD_NUMBERS).join('|')})\\b`,
        'g',
      ),
    ),
  ];

  tokens.forEach((t, i) => {
    const start = t.index;
    const end = start + t[0].length;
    const isWord = t[3] !== undefined;
    const value = isWord ? WORD_NUMBERS[t[3]] : Number(t[1].replace(/,/g, ''));
    const numText = isWord ? String(value) : t[1].replace(/,/g, '');

    // Context: back to the previous number or sentence start, forward to the next number or sentence end.
    const sentence = sentenceOf(start);
    const prevEnd = i > 0 ? tokens[i - 1].index + tokens[i - 1][0].length : 0;
    const nextStart = i + 1 < tokens.length ? tokens[i + 1].index : lower.length;
    const back = lower.slice(Math.max(prevEnd, sentence.start), start);
    const fwd = lower.slice(end, Math.min(nextStart, sentence.end));
    const fwdClause = fwd.split(/[,:()]/)[0];
    const backClause = back.replace(/[\s,:(]+$/, '').split(/[,:()]/).pop() ?? '';
    const near = `${back} ${fwd}`;

    // A minus sign right before the number ("-9 minutes"). Every figure in the log is zero or more.
    // Any dash not glued to a letter or digit on its left counts as a minus ("-9", "(-9", '"-9'); "3-5" is a range.
    if (!isWord && /(?:^|[^\w.,])[-\u2212]$/.test(lower.slice(Math.max(0, start - 2), start))) {
      claim('number', start - 1, end, false, 'a negative figure; every count, time and share in the log is zero or more');
      return;
    }
    if (!isWord && /^\d{4}$/.test(numText) && value >= 1900 && value <= 2100) {
      claim('number', start, end, value === year, value === year ? 'year of the report' : `year should be ${year}`);
      return;
    }

    let unit: Unit = 'count';
    let scale = 1;
    if (t[2]) unit = 'percent';
    else if (/^\s*-?\s*(?:minutes?|mins?)\b/.test(fwd)) unit = 'minutes';
    else if (/^\s*-?\s*(?:seconds?|secs?)\b/.test(fwd)) [unit, scale] = ['minutes', 1 / 60];
    else if (/^\s*-?\s*(?:hours?|hrs?)\b/.test(fwd)) [unit, scale] = ['minutes', 60];

    let candidates = allFacts.filter((f) => f.unit === unit);
    const narrow = (tag: string) => {
      const n = candidates.filter((f) => f.tags.includes(tag));
      if (n.length) candidates = n;
      return n.length > 0;
    };
    let label = '';
    let weak = false;
    let directionError: string | undefined;

    if (unit === 'count') {
      // "6 of 247 missed": the second number is a total, and the first takes the label after it.
      const denominator = i > 0 && tokens[i - 1].index >= sentence.start && /^\s*of\s+(?:the\s+)?$/.test(back);
      const next = tokens[i + 1];
      const labelAfterNext =
        next && next.index < sentence.end && /^\s*of\s+(?:the\s+)?$/.test(fwd)
          ? lower.slice(next.index + next[0].length, sentence.end).split(/[,:()]/)[0]
          : undefined;
      // "one of the cameras" counts part of a group, and the facts don't split groups.
      if (!labelAfterNext && /^\s*of\b/.test(fwd)) {
        skip(unchecked, start, end, "counts part of a group, which the facts don't break down");
        return;
      }
      // Number words only count as claims when a label follows within a few words.
      const window = labelAfterNext ?? (isWord ? fwdClause.split(/\s+/).slice(0, 6).join(' ') : fwdClause);
      const specific = denominator ? 'total' : earliest(SPECIFIC_COUNT_WORDS, window);
      // "four reports missed, two routine and two severe": a bare class word counts that class,
      // and takes the miss label when the sentence is about misses.
      const bareClass = specific ? undefined : /^\s*(routine|severe)\b/.exec(window)?.[1];
      const bareMissed = bareClass !== undefined && MISSED_RE.test(lower.slice(sentence.start, start));
      const tag =
        specific ??
        (bareClass && (bareMissed ? 'missed' : bareClass)) ??
        firstInOrder(GENERIC_COUNT_WORDS, window) ??
        (isWord ? undefined : earliest(SPECIFIC_COUNT_WORDS, backClause) ?? firstInOrder(GENERIC_COUNT_WORDS, backClause));
      if (!tag) {
        if (!isWord) {
          weak = true;
        } else if (t[3] === 'no' || t[3] === 'single') {
          return; // "no more than", "a single": ordinary words unless a count label follows.
        } else if (t[3] === 'one' && /\b(?:the|this|that|each|which|any|every)\s+$/.test(lower.slice(sentence.start, start))) {
          skip(notFigures, start, end, 'a pronoun ("the one on December 2"), not a count');
          return;
        } else {
          skip(unchecked, start, end, "no label next to it, so the check can't tell what it counts");
          return;
        }
      } else {
        label = tag;
        // A count of severe events is not a count of severe misses, even when the two are equal.
        candidates = candidates.filter((f) => f.tags.includes(tag) && (tag === 'missed' || !f.tags.includes('missed')));
        if (bareMissed) narrow(bareClass);
        else if (tag === 'missed' || tag === 'total') {
          const cls = classNear(lower, sentence.start, Math.min(sentence.end, end + window.length + 1), start);
          if (cls) narrow(cls);
        }
      }
    } else if (unit === 'percent') {
      label = MISSED_RE.test(near) ? 'missed' : 'within';
      narrow(label);
    } else {
      // Minutes: a target, the median, the p90, or one severe event's time to report.
      const isTarget =
        /^\s*-?\s*minutes?\s+(?:severe\s+|routine\s+)?(?:target|goal|sla|limit)/.test(fwd) ||
        /\b(?:target|goal|sla|limit)\b[\w\s]{0,20}?\b(?:is|was|of|at)\s*$/.test(back);
      const stat = isTarget ? 'target' : /\bmedian\b/.test(back) ? 'median' : P90_WORDS.test(back) ? 'p90' : 'event';
      label = stat;
      if (stat === 'p90') directionError = p90DirectionError(back, fwd);
      if (stat === 'event') {
        // Pin the event by the date and type written in the same sentence. Unpinned means value-only.
        const date = dateBefore(start);
        const type = typeNear(start);
        const pinned = narrow('event') && ((date !== undefined && narrow(`date:${date}`)) || (type !== undefined && narrow(type)));
        if (date && type) narrow(type);
        if (!pinned) weak = true;
      } else {
        candidates = candidates.filter((f) => f.tags.includes(stat));
        const cls = classNear(lower, sentence.start, sentence.end, start);
        if (cls) narrow(cls);
      }
    }

    const stated = value * scale;
    const hit = candidates.find((f) =>
      scale === 1 ? sameValue(stated, numText, f.value) : Math.abs(stated - f.value) <= (scale < 1 ? 3 / 60 : 3),
    );
    const unitWord = unit === 'percent' ? '%' : unit === 'minutes' ? ' min' : '';
    if (hit && directionError) {
      claim('number', start, end, false, `value matches ${hit.label} (${hit.value}${unitWord}) but ${directionError}`);
      return;
    }
    claim(
      'number',
      start,
      end,
      Boolean(hit),
      hit
        ? `${weak ? 'matches by value only: ' : 'matches '}${hit.label} (${hit.value}${unitWord})`
        : candidates.length
          ? `says ${numText}${unitWord}${label ? ` for ${label.replace(/_/g, ' ')}` : ''}; computed ${candidates
              .map((f) => `${f.label} = ${f.value}${unitWord}`)
              .join(', ')}`
          : `no computed ${label ? label.replace(/_/g, ' ') + ' ' : ''}figure to back ${numText}${unitWord}`,
      weak,
      !hit && candidates.length === 1 && scale === 1 ? candidates[0].value : undefined,
    );
  });

  // 6. The sweep: every number in the text must now sit inside a claim, an unchecked entry or a non-figure.
  const seen = new Uint8Array(text.length);
  for (const c of [...claims, ...unchecked, ...notFigures]) if (c.start >= 0) seen.fill(1, c.start, c.end);
  for (const m of lower.matchAll(ANY_NUMBER)) {
    const end = m.index + m[0].length;
    if (!seen.subarray(m.index, end).includes(0)) continue;
    skip(unchecked, m.index, end, ORDINAL.test(m[0]) ? 'an ordinal; the facts hold no rankings' : 'a number the check does not read');
  }

  const byStart = (a: { start: number }, b: { start: number }) => a.start - b.start;
  claims.sort(byStart);
  unchecked.sort(byStart);
  notFigures.sort(byStart);
  const problems = claims.filter((c) => !c.ok);
  const verdict: Verdict = problems.length ? 'fail' : unchecked.length ? 'review' : 'pass';
  return { verdict, pass: verdict === 'pass', claims, problems, unchecked, notFigures };
}
