import './style.css';
import eventsCsv from '../data/events.csv?raw';
import contractsJson from '../data/contracts.json';
import zohoJson from '../data/zoho-accounts.json';
import aiDraftsJson from '../data/ai-drafts.json';
import { checkDraft, type CheckResult } from './lib/checkDraft.ts';
import { FULL_PERIOD, SUMMARY_WEEK, WEEKS, loadDataset } from './lib/data.ts';
import { inRange, minutes1, missedTarget, onTimePct, secondsOver, siteMetrics, targetFor, type SiteMetrics } from './lib/metrics.ts';
import { slackAlert, zohoDeskTicket } from './lib/payloads.ts';
import { buildSummaryFacts, factChanges, type SummaryFacts } from './lib/summaryFacts.ts';
import {
  EVENT_LABELS,
  EVENT_TYPES,
  isSevere,
  type Contract,
  type DateRange,
  type MonitoringEvent,
  type ZohoAccountsResponse,
} from './lib/types.ts';

const REPO = 'https://github.com/PohTeyToe/birdseye-security-demo';

// ---------- Data ----------

const ds = loadDataset(eventsCsv, contractsJson as Contract[], zohoJson as unknown as ZohoAccountsResponse);
const sites = ds.contracts.map((c) => ({ site: c.siteName, client: ds.accountFor(c).Account_Name }));

interface SavedDraft {
  siteId: string;
  facts: SummaryFacts;
  text: string;
}
const ai = aiDraftsJson as unknown as { model: string; command: string; generatedAt: string; drafts: SavedDraft[] };

const checked = ai.drafts.map((d) => {
  const c = ds.contracts.find((x) => x.siteId === d.siteId) as Contract;
  const facts = buildSummaryFacts(ds.events, c, ds.accountFor(c), SUMMARY_WEEK);
  return {
    contract: c,
    text: d.text,
    facts,
    given: d.facts,
    changes: factChanges(d.facts, facts),
    result: checkDraft(d.text, facts, sites),
  };
});
// Failed drafts first, then the ones a person has to read: they are what a reviewer needs.
const ORDER = { fail: 0, review: 1, pass: 2 };
checked.sort((a, b) => ORDER[a.result.verdict] - ORDER[b.result.verdict]);
const passCount = checked.filter((d) => d.result.pass).length;
const reviewCount = checked.filter((d) => d.result.verdict === 'review').length;
const total = (f: (r: CheckResult) => number) => checked.reduce((k, d) => k + f(d.result), 0);
const claimCount = total((r) => r.claims.length);
const problemCount = total((r) => r.problems.length);
const uncheckedCount = total((r) => r.unchecked.length);

// ---------- State ----------

type Tab = 'summaries' | 'ops' | 'cs' | 'alerts';
type Period = 'all' | 'w1' | 'w2';
const state: { tab: Tab; period: Period; alertId: string } = { tab: 'summaries', period: 'all', alertId: '' };
const PERIODS: Record<Period, DateRange> = { all: FULL_PERIOD, w1: WEEKS[0], w2: WEEKS[1] };

// ---------- Formatting ----------

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const fmtStamp = (ts: string) => `${fmtDay(ts.slice(0, 10))}, ${ts.slice(11, 16)}`;
/** Seconds shown as minutes to one decimal. */
const fmtMin = (sec: number | null) => (sec === null ? 'n/a' : minutes1(sec).toFixed(1));
const fmtPct = (x: number | null) => (x === null ? 'n/a' : `${x}%`);
const fmtRange = (r: DateRange) => `${fmtDay(r.start)} to ${fmtDay(r.end)}`;
const n = (x: number) => x.toLocaleString('en-CA');

// ---------- Intro ----------

function intro(): string {
  return `
  <header class="top">
    <p class="kicker">Demo with mock data</p>
    <h1>Yard report check</h1>
    <div class="intro">
      <p>Birdseye sells remote yard supervision with 99.99% reporting accuracy. An AI-written weekly report that gets one number wrong undercuts that claim right in the client's inbox. So I built the small internal tool I'd expect to own as an intern. It turns the monitoring event sheet into per-site report times, has Claude draft each client's weekly summary, and then a code check tests every number, date and site name in each draft against the computed metrics before anyone would send it. A number it can't tie to a metric is listed as not checked, so a person reads it.</p>
      <p>Start with <strong>Weekly summaries</strong>: ${passCount} of ${checked.length} Claude drafts passed. Two describe the slowest reports backwards. A third repeats a p90 that my own code had rounded down by mistake before Claude saw it. The check points to the exact sentence in each.${
        reviewCount ? ` ${reviewCount === 1 ? 'One more has' : `${reviewCount} more have`} no mismatch but ${uncheckedCount} numbers the check couldn't read, so a person reads them first.` : ''
      } <strong>Ops</strong> and <strong>Customer success</strong> show the metrics, and <strong>Alerts</strong> shows the Slack and Zoho Desk payloads a severe event would produce. Nothing is sent, and every site, account and event here is mock data I generated. I don't know how Birdseye's real systems work. This is my reading of the job posting.</p>
      <p class="disclaimer">Built from Birdseye's public job posting and website. Not made with or for Birdseye, and Birdseye isn't involved.</p>
    </div>
  </header>`;
}

function dataNote(): string {
  const rej = ds.rejected
    .map((r) => `line ${r.line} (${esc(r.eventId)}): ${esc(r.reason)}`)
    .join('; ');
  return `<p class="data-note"><span class="mock">Mock data</span> ${ds.contracts.length} made-up client sites, ${fmtRange(
    FULL_PERIOD,
  )}, 2026, Eastern time. ${n(ds.events.length)} events read from <code>events.csv</code>, accounts from a mock Zoho CRM v2 Accounts response, targets from <code>contracts.json</code>. ${
    ds.rejected.length
  } rows skipped: ${rej}.</p>`;
}

// ---------- Tabs ----------

const TABS: [Tab, string][] = [
  ['summaries', 'Weekly summaries'],
  ['ops', 'Ops'],
  ['cs', 'Customer success'],
  ['alerts', 'Alerts'],
];

function tabs(): string {
  return `<nav class="tabs" role="tablist">${TABS.map(
    ([id, label]) =>
      `<button role="tab" aria-selected="${state.tab === id}" data-tab="${id}">${label}${
        id === 'summaries' ? ` <span class="pill ${passCount === checked.length ? 'ok' : 'bad'}">${passCount}/${checked.length}</span>` : ''
      }</button>`,
  ).join('')}</nav>`;
}

function periodPicker(): string {
  const opts: [Period, string][] = [
    ['all', `Both weeks`],
    ['w1', fmtRange(WEEKS[0])],
    ['w2', fmtRange(WEEKS[1])],
  ];
  return `<div class="period" role="group" aria-label="Period">${opts
    .map(([id, label]) => `<button data-period="${id}" aria-pressed="${state.period === id}">${label}</button>`)
    .join('')}</div>`;
}

// ---------- Weekly summaries ----------

function highlight(text: string, r: CheckResult): string {
  const marks = [
    ...r.claims.map((c) => ({ ...c, cls: c.ok ? (c.weak ? 'weak' : 'ok') : 'bad' })),
    ...r.unchecked.map((u) => ({ ...u, cls: 'unchecked', detail: `Not checked: ${u.why}` })),
  ].sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const c of marks) {
    if (c.start < pos || c.start < 0) continue;
    out += esc(text.slice(pos, c.start));
    out += `<mark class="${c.cls}" title="${esc(c.detail)}">${esc(text.slice(c.start, c.end))}</mark>`;
    pos = c.end;
  }
  out += esc(text.slice(pos));
  return out
    .split(/\n\s*\n/)
    .map((p) => `<p>${p}</p>`)
    .join('');
}

function claimTable(r: CheckResult): string {
  const rows = [
    ...r.claims.map((c) => ({
      start: c.start,
      row: `<tr class="${c.ok ? '' : 'row-bad'}"><td>${esc(c.text)}</td><td>${c.kind}</td><td>${c.ok ? (c.weak ? 'value only: ' : '') : '<b>Mismatch:</b> '}${esc(
        c.detail.replace(/^matches by value only: /, ''),
      )}</td></tr>`,
    })),
    ...[...r.unchecked.map((u) => ({ ...u, kind: 'not checked' })), ...r.notFigures.map((u) => ({ ...u, kind: 'not a figure' }))].map((u) => ({
      start: u.start,
      row: `<tr class="row-muted"><td>${esc(u.text)}</td><td>${u.kind}</td><td>${esc(u.why)}</td></tr>`,
    })),
  ].sort((a, b) => a.start - b.start);
  return `<div class="scroll"><table class="claims"><thead><tr><th>Text</th><th>Kind</th><th>Result</th></tr></thead><tbody>${rows
    .map((x) => x.row)
    .join('')}</tbody></table></div>`;
}

const VERDICT = { pass: ['ok', 'Pass'], review: ['warn', 'Needs a read'], fail: ['bad', 'Fail'] } as const;

function draftCard(
  d: { contract: Contract; text: string; facts: SummaryFacts; result: CheckResult; given: SummaryFacts; changes: string[] },
  label: string,
): string {
  const r = d.result;
  return `<article class="card draft" id="draft-${d.contract.siteId}">
    <header class="card-head">
      <div><h3>${esc(d.contract.siteName)}</h3><p class="sub">${esc(d.facts.client)} · week of ${fmtRange(SUMMARY_WEEK)}</p></div>
      <span class="verdict ${VERDICT[r.verdict][0]}">${VERDICT[r.verdict][1]}</span>
    </header>
    <p class="ai-label">${label}</p>
    ${
      d.changes.length
        ? `<p class="warn">Claude was given facts that differ from the ones computed now: ${d.changes
            .map((x) => `<code>${esc(x)}</code>`)
            .join(', ')}. The check uses the current facts. <code>npm run draft</code> makes a fresh draft.</p>`
        : ''
    }
    <div class="draft-text">${highlight(d.text, r)}</div>
    ${
      r.problems.length
        ? `<ul class="problems">${r.problems.map((p) => `<li><b>"${esc(p.text)}"</b>: ${esc(p.detail)}</li>`).join('')}</ul>`
        : ''
    }
    ${
      r.unchecked.length
        ? `<div class="unchecked-list"><p>${r.unchecked.length} ${r.unchecked.length === 1 ? 'number' : 'numbers'} not checked. A person reads ${
            r.unchecked.length === 1 ? 'it' : 'them'
          } before this goes out.</p><ul>${r.unchecked
            .map((u) => `<li><b>"${esc(u.text)}"</b>: ${esc(u.why)}. In: <q>${esc(u.sentence)}</q></li>`)
            .join('')}</ul></div>`
        : ''
    }
    ${r.pass ? `<p class="clean">${r.claims.length} claims checked, 0 not checked, no mismatches.</p>` : ''}
    <details><summary>All ${r.claims.length} checked claims, ${r.unchecked.length} not checked${
      r.notFigures.length ? `, ${r.notFigures.length} read as not a figure` : ''
    }</summary>${claimTable(r)}</details>
    <details><summary>Facts the model was given</summary><pre>${esc(JSON.stringify(d.given, null, 2))}</pre></details>
  </article>`;
}

function summariesView(): string {
  const when = new Date(ai.generatedAt).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  const weak = checked.reduce((k, d) => k + d.result.claims.filter((c) => c.weak).length, 0);
  return `<section class="panel">
    <h2>Weekly client summaries, ${fmtRange(SUMMARY_WEEK)}</h2>
    <p>Claude drafted one summary per site from that site's computed facts. The check then reads every number, date, time of day and site name in a draft and matches each to the metric its sentence names: a median against the median, a seal check count against seal checks, an event's time to report against that event. A number it can't tie to a metric ("One did not.") is listed as not checked, with its sentence. A draft passes only if every number was checked and every claim matches. No mismatch but some numbers not checked means "Needs a read".</p>
    <div class="result-line">
      <strong>Result of the real run:</strong> ${passCount} of ${checked.length} drafts pass, ${reviewCount} ${reviewCount === 1 ? 'needs' : 'need'} a read, ${
        checked.length - passCount - reviewCount
      } fail. ${n(claimCount)} claims checked, ${uncheckedCount} numbers not checked, ${problemCount} mismatches${
        weak ? `, ${weak} matched on value only` : ''
      }.
    </div>
    <p class="legend"><mark class="ok">green</mark> matches its metric <mark class="weak">amber</mark> matches on value only, no label next to it <mark class="bad">red</mark> mismatch <mark class="unchecked">grey</mark> not checked. Hover or tap a mark for the detail.</p>
    <details class="note"><summary>How I tested the check itself</summary>
      <p>The first version of the check failed all 6 drafts, mostly by misreading correct text. "90 percent arrived within 4.4 minutes" is a correct way to state the p90, "reached you in 5.3 minutes and missed the target" is an event's time and not the target, and "6 of 247 missed it" is a count out of a total. I fixed those and added a test for each. That fix also let through "the slowest 10 percent took 4.3 minutes or less", which is backwards: the slowest tenth took that long or longer. A reviewer caught it. The check now tests which way a p90 sentence points, and it fails Claude's Ironwood and Bluewater drafts on that sentence. The drafts were never regenerated or edited.</p>
      <p>A later review found a bug in my metric code, not in the check. I turned each timestamp into fractional minutes and then subtracted, and the float error rounded some values down. Kestrel's p90 is 189 seconds, 3.15 minutes, and showed as 3.1 instead of 3.2. Claude was given 3.1 and repeated it. Times are now subtracted in whole seconds and rounded with one integer rule. With the right facts, the check fails Kestrel's draft on that 3.1. Each draft that was given an old value says so above its text.</p>
      <p>A second review found a gap in the check. A number word with no label next to it was skipped without a trace. Harbourview's draft ends "two routine and two severe", and changing it to "nine routine" still passed. The check now reads a bare "routine" or "severe" in a sentence about misses as a miss count, so that edit fails. It also ends with a sweep that puts any number it couldn't tie to a fact on a "not checked" list. That moved Lakeshore's draft from pass to "Needs a read": "One did not." and "twice on December 6" are right, but the check can't prove it.</p>
    </details>
    <div class="cards">${checked
      .map((d) => draftCard(d, `AI-drafted by Claude (<code>${esc(ai.model)}</code>), run offline on ${fmtDay(when)}, ${when.slice(0, 4)} with the Claude Code CLI. Saved as returned, not edited.`))
      .join('')}</div>
  </section>`;
}

// ---------- Ops ----------

function opsView(): string {
  const range = PERIODS[state.period];
  const ms = ds.contracts.map((c) => ({ c, m: siteMetrics(ds.events, c, range) }));
  const total = ms.reduce((k, x) => k + x.m.total, 0);
  const severe = ms.reduce((k, x) => k + x.m.severe.count, 0);
  const late = ms.flatMap((x) => x.m.misses.map((e) => ({ e, c: x.c })));
  late.sort((a, b) => secondsOver(b.e, b.c) - secondsOver(a.e, a.c));
  const severeLate = late.filter((x) => isSevere(x.e.type)).length;

  const head = `<tr><th class="site">Site</th>${EVENT_TYPES.map((t) => `<th>${EVENT_LABELS[t]}</th>`).join('')}<th>Total</th></tr>`;
  const rows = ms
    .map(
      ({ c, m }) =>
        `<tr><th class="site">${esc(c.siteName)}</th>${EVENT_TYPES.map(
          (t) => `<td class="${isSevere(t) && m.counts[t] ? 'hot' : ''}">${m.counts[t]}</td>`,
        ).join('')}<td><b>${m.total}</b></td></tr>`,
    )
    .join('');

  const timeCell = (sec: number | null, target: number) =>
    `<td class="${sec !== null && sec > 60 * target ? 'over' : ''}">${fmtMin(sec)}</td>`;
  const timeRows = ms
    .map(
      ({ c, m }) => `<tr><th class="site">${esc(c.siteName)}</th>
        ${timeCell(m.routine.medianSec, m.routine.targetMin)}${timeCell(m.routine.p90Sec, m.routine.targetMin)}<td class="muted">${m.routine.targetMin}</td>
        ${timeCell(m.severe.medianSec, m.severe.targetMin)}${timeCell(m.severe.p90Sec, m.severe.targetMin)}<td class="muted">${m.severe.targetMin}</td>
        <td class="${m.routine.misses ? 'warnc' : ''}">${m.routine.misses}</td><td class="${m.severe.misses ? 'over' : ''}">${m.severe.misses}</td></tr>`,
    )
    .join('');

  return `<section class="panel">
    <div class="panel-head"><h2>Ops view</h2>${periodPicker()}</div>
    <div class="kpis">
      <div class="kpi"><span>${n(total)}</span>events</div>
      <div class="kpi"><span>${severe}</span>severe events</div>
      <div class="kpi ${late.length ? 'warn' : ''}"><span>${late.length}</span>reports past target</div>
      <div class="kpi ${severeLate ? 'bad' : ''}"><span>${severeLate}</span>severe reports past target</div>
    </div>
    <h3>Events by site</h3>
    <div class="scroll"><table class="grid"><thead>${head}</thead><tbody>${rows}</tbody></table></div>
    <h3>Minutes from seen to reported</h3>
    <p class="hint">Severe means unauthorized entry or safety incident. Each class has its own contract target. Red cells are over target. p90 is the nearest-rank 90th percentile: 9 in 10 reports were this fast or faster.</p>
    <div class="scroll"><table class="grid"><thead>
      <tr><th class="site" rowspan="2">Site</th><th colspan="3">Routine</th><th colspan="3">Severe</th><th colspan="2">Past target</th></tr>
      <tr><th>Median</th><th>p90</th><th>Target</th><th>Median</th><th>p90</th><th>Target</th><th>Routine</th><th>Severe</th></tr>
    </thead><tbody>${timeRows}</tbody></table></div>
    <h3>Reports past target, worst first</h3>
    ${
      late.length
        ? `<div class="scroll"><table class="grid list"><thead><tr><th class="site">Seen</th><th>Site</th><th>Event</th><th>Minutes</th><th>Target</th><th>Camera</th><th>Agent</th></tr></thead><tbody>${late
            .slice(0, 15)
            .map(
              ({ e, c }) =>
                `<tr><th class="site">${fmtStamp(e.seenAt)}</th><td>${esc(c.siteName)}</td><td class="${isSevere(e.type) ? 'hot' : ''}">${
                  EVENT_LABELS[e.type]
                }</td><td class="over">${fmtMin(e.delaySec)}</td><td>${targetFor(e, c)}</td><td>${esc(e.camera)}</td><td>${esc(e.agentId)}</td></tr>`,
            )
            .join('')}</tbody></table></div>${late.length > 15 ? `<p class="hint">Showing 15 of ${late.length}.</p>` : ''}`
        : '<p>None in this period.</p>'
    }
  </section>`;
}

// ---------- Customer success ----------

function csStatus(m: SiteMetrics): [string, string, string] {
  if (m.severe.misses > 0) return ['bad', 'Call the client', `${m.severe.misses} severe report${m.severe.misses > 1 ? 's' : ''} past target`];
  const r = m.routine;
  if (100 * (r.count - r.misses) < 99 * r.count) return ['warn', 'Watch', `routine on time below 99%`];
  return ['ok', 'On track', 'all severe reports on time, routine at or above 99%'];
}

function csView(): string {
  const range = PERIODS[state.period];
  const cards = ds.contracts
    .map((c) => {
      const a = ds.accountFor(c);
      const m = siteMetrics(ds.events, c, range);
      const [cls, status, why] = csStatus(m);
      return `<article class="card account">
        <header class="card-head">
          <div><h3>${esc(a.Account_Name)}</h3><p class="sub">${esc(c.siteName)} · ${esc(a.Contract_Tier)}</p></div>
          <span class="verdict ${cls}">${status}</span>
        </header>
        <p class="why">${esc(why)}</p>
        <dl class="facts">
          <div><dt>Events</dt><dd>${n(m.total)}</dd></div>
          <div><dt>Routine on time</dt><dd>${fmtPct(onTimePct(m.routine))} <small>target ${m.routine.targetMin} min</small></dd></div>
          <div><dt>Severe on time</dt><dd>${m.severe.count ? `${m.severe.count - m.severe.misses} of ${m.severe.count}` : 'none'} <small>target ${m.severe.targetMin} min</small></dd></div>
          <div><dt>Account owner</dt><dd>${esc(a.Owner.name)}</dd></div>
        </dl>
        ${
          m.severeEvents.length
            ? `<ul class="sev">${m.severeEvents
                .map(
                  (e) =>
                    `<li class="${missedTarget(e, c) ? 'late' : ''}">${fmtStamp(e.seenAt)} · ${EVENT_LABELS[e.type]} · ${fmtMin(e.delaySec)} min</li>`,
                )
                .join('')}</ul>`
            : ''
        }
        <p class="crm">Zoho account <code>${esc(a.id)}</code> · ${esc(a.Account_Number)}</p>
        <button class="link" data-goto="${c.siteId}">Read the ${fmtRange(SUMMARY_WEEK)} summary</button>
      </article>`;
    })
    .join('');
  return `<section class="panel">
    <div class="panel-head"><h2>Customer success view</h2>${periodPicker()}</div>
    <p class="hint">One card per client account, joined from the mock Zoho CRM response by account ID. The status rule is simple on purpose: any severe report past target means call the client; routine on time under 99% means watch.</p>
    <div class="cards two">${cards}</div>
  </section>`;
}

// ---------- Alerts ----------

function mrkdwn(s: string): string {
  return esc(s)
    .replace(/\*([^*]+)\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');
}

type Block = { type: string; text?: { text: string }; fields?: { text: string }[]; elements?: { text: string | { text: string } }[] };

function slackPreview(p: ReturnType<typeof slackAlert>): string {
  const blocks = (p.blocks as Block[])
    .map((b) => {
      if (b.type === 'header') return `<div class="s-header">${esc(b.text?.text)}</div>`;
      if (b.type === 'section')
        return `<div class="s-section">${b.text ? `<p>${mrkdwn(b.text.text)}</p>` : ''}${
          b.fields ? `<div class="s-fields">${b.fields.map((f) => `<div>${mrkdwn(f.text)}</div>`).join('')}</div>` : ''
        }</div>`;
      if (b.type === 'context') return `<div class="s-context">${(b.elements ?? []).map((e) => mrkdwn(String(e.text))).join(' ')}</div>`;
      if (b.type === 'actions')
        return `<div class="s-actions">${(b.elements ?? [])
          .map((e) => `<span class="s-btn">${esc(typeof e.text === 'string' ? e.text : e.text.text)}</span>`)
          .join('')}</div>`;
      return '';
    })
    .join('');
  return `<div class="slack"><div class="s-meta"><span class="s-app">Yard alerts</span><span class="s-tag">APP</span><span class="s-chan">${esc(
    p.channel,
  )}</span></div>${blocks}</div>`;
}

function deskPreview(t: ReturnType<typeof zohoDeskTicket>): string {
  return `<div class="desk">
    <div class="d-row"><span class="d-pri">${esc(t.priority)}</span><span class="d-status">${esc(t.status)}</span><span class="muted">${esc(t.classification)} · ${esc(
      t.category,
    )}</span></div>
    <h4>${esc(t.subject)}</h4>
    <p class="d-desc">${esc(t.description).replace(/\n/g, '<br>')}</p>
    <dl class="d-meta">
      <div><dt>Contact</dt><dd>${esc(t.contact.email)}</dd></div>
      <div><dt>Due</dt><dd>${esc(t.dueDate)}</dd></div>
      ${Object.entries(t.cf)
        .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
        .join('')}
    </dl>
  </div>`;
}

function alertsView(): string {
  const range = PERIODS[state.period];
  const severe = ds.events.filter((e) => isSevere(e.type) && inRange(e, range));
  const contractOf = (e: MonitoringEvent) => ds.contracts.find((c) => c.siteId === e.siteId) as Contract;
  if (!severe.find((e) => e.id === state.alertId)) {
    // Default to the worst miss in the period, so the first thing shown is the case that matters.
    const worst = [...severe].sort((a, b) => secondsOver(b, contractOf(b)) - secondsOver(a, contractOf(a)))[0];
    state.alertId = worst?.id ?? '';
  }
  const e = severe.find((x) => x.id === state.alertId);
  if (!e) return `<section class="panel"><div class="panel-head"><h2>Alerts</h2>${periodPicker()}</div><p>No severe events in this period.</p></section>`;
  const c = contractOf(e);
  const a = ds.accountFor(c);
  const slack = slackAlert(e, c, a);
  const ticket = zohoDeskTicket(e, c, a);
  return `<section class="panel">
    <div class="panel-head"><h2>Alerts</h2>${periodPicker()}</div>
    <p>When an agent reports a severe event, two messages would go out: a Slack post to the ops channel and a Zoho Desk ticket so customer success can follow up with the client. This page builds both payloads from the event row. <strong>Nothing is sent and there are no keys in this build.</strong> The shapes follow Slack's <a href="https://docs.slack.dev/reference/methods/chat.postMessage" target="_blank" rel="noopener">chat.postMessage</a> with <a href="https://docs.slack.dev/reference/block-kit/blocks" target="_blank" rel="noopener">Block Kit</a> and Zoho Desk's <a href="https://desk.zoho.com/DeskAPIDocument#Tickets#Tickets_Createaticket" target="_blank" rel="noopener">Create a ticket</a>.</p>
    <label class="pick">Severe event (${severe.length} in this period)
      <select id="alert-event">${severe
        .map(
          (x) =>
            `<option value="${x.id}" ${x.id === e.id ? 'selected' : ''}>${fmtStamp(x.seenAt)} · ${esc(contractOf(x).siteName)} · ${
              EVENT_LABELS[x.type]
            } · ${fmtMin(x.delaySec)} min${missedTarget(x, contractOf(x)) ? ' (late)' : ''}</option>`,
        )
        .join('')}</select>
    </label>
    <div class="pair">
      <div><h3>Slack message</h3>${slackPreview(slack)}<details><summary>Payload JSON</summary><pre>${esc(JSON.stringify(slack, null, 2))}</pre></details></div>
      <div><h3>Zoho Desk ticket</h3>${deskPreview(ticket)}<details><summary>Payload JSON (POST /api/v1/tickets)</summary><pre>${esc(
        JSON.stringify(ticket, null, 2),
      )}</pre></details></div>
    </div>
  </section>`;
}

// ---------- Page ----------

const app = document.querySelector<HTMLDivElement>('#app') as HTMLDivElement;

function render(): void {
  const view = { summaries: summariesView, ops: opsView, cs: csView, alerts: alertsView }[state.tab]();
  app.innerHTML = `<main class="wrap">
    ${intro()}
    ${dataNote()}
    ${tabs()}
    ${view}
    <footer>
      <p>Built by Abdallah Safi. Code, data generator, prompt and tests: <a href="${REPO}" target="_blank" rel="noopener">${REPO.replace('https://', '')}</a>.</p>
      <p>Built from Birdseye's public job posting and website. Not made with or for Birdseye, and Birdseye isn't involved. All sites, accounts, people and events are mock.</p>
    </footer>
  </main>`;
}

app.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-tab],[data-period],[data-goto]');
  if (!el) return;
  if (el.dataset.tab) state.tab = el.dataset.tab as Tab;
  if (el.dataset.period) state.period = el.dataset.period as Period;
  if (el.dataset.goto) state.tab = 'summaries';
  render();
  if (el.dataset.goto) document.getElementById(`draft-${el.dataset.goto}`)?.scrollIntoView({ behavior: 'smooth' });
});
app.addEventListener('change', (ev) => {
  const el = ev.target as HTMLSelectElement;
  if (el.id === 'alert-event') {
    state.alertId = el.value;
    render();
  }
});

render();
