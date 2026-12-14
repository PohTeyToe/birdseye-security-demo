import { checkDraft, type CheckResult, type SiteName } from './checkDraft.ts';
import type { SummaryFacts } from './summaryFacts.ts';

/** A one-click change to a report, offered only after the check confirms what it does. */
export interface SuggestedEdit {
  kind: 'fix' | 'count' | 'date';
  label: string;
  text: string;
}

const BACKWARDS_AFTER = /^(\s*-?\s*(?:minutes?|mins?)\s+or\s+)(less|fewer|faster|under|sooner|more|longer|over|slower)\b/;
const FLIP: Record<string, string> = {
  less: 'more', fewer: 'more', faster: 'slower', under: 'over', sooner: 'later',
  more: 'less', longer: 'shorter', over: 'under', slower: 'faster',
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const splice = (s: string, start: number, end: number, insert: string) => s.slice(0, start) + insert + s.slice(end);

/** The first flagged claim rewritten to what the log says, if the check can name it. */
function fixFirst(text: string, r: CheckResult): string | undefined {
  for (const p of r.problems) {
    if (p.kind !== 'number') continue;
    if (/backwards/.test(p.detail)) {
      const m = BACKWARDS_AFTER.exec(text.slice(p.end));
      if (m) return splice(text, p.end + m[1].length, p.end + m[0].length, FLIP[m[2].toLowerCase()]);
    }
    if (p.expected !== undefined) {
      const written = p.text.includes('.') ? p.text.split('.')[1].length : 0;
      const digits = Math.min(Math.max(written, String(p.expected).includes('.') ? 1 : 0), 3);
      return splice(text, p.start, p.end, p.expected.toFixed(digits));
    }
  }
  return undefined;
}

/** A matched whole-number count, changed by one. */
function nudgeCount(text: string, r: CheckResult): { text: string; from: string; to: string } | undefined {
  const c = r.claims.find((x) => x.kind === 'number' && x.ok && !x.weak && /^\d{2,3}$/.test(x.text));
  if (!c) return undefined;
  const to = String(Number(c.text) + 1);
  return { text: splice(text, c.start, c.end, to), from: c.text, to };
}

/** A matched "Month D" date moved one day earlier. */
function moveDate(text: string, r: CheckResult): { text: string; from: string; to: string } | undefined {
  for (const c of r.claims) {
    if (c.kind !== 'date' || !c.ok) continue;
    const m = /^([A-Za-z]+)\s+(\d{1,2})$/.exec(c.text.trim());
    if (!m || !MONTHS.includes(m[1].toLowerCase()) || Number(m[2]) < 2) continue;
    const to = `${m[1]} ${Number(m[2]) - 1}`;
    return { text: splice(text, c.start, c.end, to), from: c.text, to };
  }
  return undefined;
}

/**
 * Up to three edits for the visitor to try. Each runs through the check first:
 * a fix is offered only if it removes a problem, a break only if it adds one.
 * Fixes are offered only on Claude's saved drafts (`offerFix`). On free text the check can misread
 * what a number counts, and a fix written from that misreading would turn a true sentence false.
 */
export function suggestEdits(text: string, facts: SummaryFacts, sites: SiteName[], offerFix = true): SuggestedEdit[] {
  const base = checkDraft(text, facts, sites);
  const out: SuggestedEdit[] = [];
  const problems = (t: string) => checkDraft(t, facts, sites).problems.length;

  const fixed = offerFix ? fixFirst(text, base) : undefined;
  if (fixed !== undefined && problems(fixed) < base.problems.length) {
    out.push({ kind: 'fix', label: 'Fix the flagged number', text: fixed });
  }
  const count = nudgeCount(text, base);
  if (count && problems(count.text) > base.problems.length) {
    out.push({ kind: 'count', label: `Change ${count.from} to ${count.to}`, text: count.text });
  }
  const date = moveDate(text, base);
  if (date && problems(date.text) > base.problems.length) {
    out.push({ kind: 'date', label: `Move ${date.from} to ${date.to}`, text: date.text });
  }
  return out;
}
