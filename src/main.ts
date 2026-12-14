import './style.css';
import eventsCsv from '../data/events.csv?raw';
import contractsJson from '../data/contracts.json';
import zohoJson from '../data/zoho-accounts.json';
import aiDraftsJson from '../data/ai-drafts.json';
import { checkDraft, type CheckResult, type SiteName } from './lib/checkDraft.ts';
import { FULL_PERIOD, SUMMARY_WEEK, loadDataset } from './lib/data.ts';
import { suggestEdits } from './lib/edits.ts';
import { CITY, HIGHWAYS, HQ, LAKE_LABEL, MAP_H, MAP_W, highwayPath, lakePath, project } from './lib/geo.ts';
import { minutes1, secondsOver } from './lib/metrics.ts';
import { slackAlert, zohoDeskTicket } from './lib/payloads.ts';
import { buildWeek, histogram, liveCounts, reportedBy, routineSpread, seenBy, type TimedEvent } from './lib/playback.ts';
import { buildSummaryFacts, factChanges, type SummaryFacts } from './lib/summaryFacts.ts';
import { EVENT_LABELS, type Contract, type ZohoAccountsResponse } from './lib/types.ts';

const REPO = 'https://github.com/PohTeyToe/birdseye-security-demo';
const SRC = {
  home: 'https://birdseyesecurity.com/',
  release:
    'https://www.prnewswire.com/news-releases/birdseye-launches-facility-supervisor-portal-to-end-yard-blind-spots-and-slash-security-costs-302593391.html',
  gate: 'https://birdseyesecurity.com/gatecore/',
  safe: 'https://birdseyesecurity.com/safecore/',
  yard: 'https://birdseyesecurity.com/yardcore/',
};
/**
 * Birdseye's own published figures (press release, Oct 24 2025): over 10 million gate transactions
 * a year, read at up to 99.99% accuracy. Accuracy is kept in hundredths of a percent so the math is exact.
 */
const GATE_READS_PER_YEAR = 10_000_000;
const ACCURACY_BP = 9999;
const gateMisses = (GATE_READS_PER_YEAR * (10000 - ACCURACY_BP)) / 10000;
/** The whole week plays in this many seconds. */
const PLAY_SECONDS = 24;

// ---------- Data ----------

const ds = loadDataset(eventsCsv, contractsJson as Contract[], zohoJson as unknown as ZohoAccountsResponse);
const sites: SiteName[] = ds.contracts.map((c) => ({ site: c.siteName, client: ds.accountFor(c).Account_Name }));
const ai = aiDraftsJson as unknown as {
  model: string;
  drafts: { siteId: string; facts: SummaryFacts; text: string }[];
};

interface Report {
  contract: Contract;
  short: string;
  facts: SummaryFacts;
  original: string;
  /** Facts Claude was given that differ from what the log gives now. */
  changes: string[];
  originalResult: CheckResult;
}

const reports: Report[] = ai.drafts.map((d) => {
  const contract = ds.contracts.find((c) => c.siteId === d.siteId) as Contract;
  const facts = buildSummaryFacts(ds.events, contract, ds.accountFor(contract), SUMMARY_WEEK);
  return {
    contract,
    short: contract.siteName.split(` ${contract.city}`)[0],
    facts,
    original: d.text,
    changes: factChanges(d.facts, facts),
    originalResult: checkDraft(d.text, facts, sites),
  };
});
const reportFor = (siteId: string) => reports.find((r) => r.contract.siteId === siteId) as Report;
const isFlipped = (r: CheckResult) => r.problems.some((p) => /backwards/.test(p.detail));
const flippedCount = reports.filter((r) => isFlipped(r.originalResult)).length;

const week = buildWeek(ds.events, ds.contracts, SUMMARY_WEEK);
const contractOf = (siteId: string) => ds.contracts.find((c) => c.siteId === siteId) as Contract;

// ---------- State ----------

const motion = matchMedia('(prefers-reduced-motion: reduce)');
/** Read live, so turning on reduced motion mid-play stops the rings at once. */
const calm = () => motion.matches;
const state = {
  siteId: (reports.find((r) => isFlipped(r.originalResult)) ?? reports[0]).contract.siteId,
  t: calm() ? week.last : week.start,
  playing: !calm(),
  texts: new Map<string, string>(),
  alertId: '',
};
const textOf = (siteId: string) => state.texts.get(siteId) ?? reportFor(siteId).original;

// ---------- Formatting ----------

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const at = (t: number) => new Date(t * 1000);
const fmtDay = (t: number) => `${DAY[at(t).getUTCDay()]} ${MON[at(t).getUTCMonth()]} ${at(t).getUTCDate()}`;
const fmtTime = (t: number) => `${String(at(t).getUTCHours()).padStart(2, '0')}:${String(at(t).getUTCMinutes()).padStart(2, '0')}`;
const n = (x: number) => x.toLocaleString('en-CA');
const ext = (href: string, label: string) => `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;

// ---------- Skeleton ----------

const weekRange = `${fmtDay(week.start).slice(4)} to ${fmtDay(week.end - 1).slice(4)}, ${at(week.start).getUTCFullYear()}`;

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
<header class="bar">
  <span class="mark" aria-hidden="true"></span>
  <span class="name">Yard report check</span>
  <nav><a href="#how">How it works</a>${ext(REPO, 'Code')}</nav>
</header>
<main>
  <section class="lede">
    <h1>At ${ACCURACY_BP / 100}%, Birdseye's ${GATE_READS_PER_YEAR / 1e6} million gate reads leave ${n(gateMisses)} to catch.</h1>
    <p class="try">Client reports need the same catch. Claude drafted ${reports.length} weekly reports; code caught ${flippedCount} with the 90th percentile backwards. Press play, pick a yard, or edit a report.
      <span class="src">Source: ${ext(SRC.release, 'Birdseye, Oct 2025')}, over ${GATE_READS_PER_YEAR / 1e6} million gate transactions a year at up to ${ACCURACY_BP / 100}% accuracy. ${n(gateMisses)} is ${(10000 - ACCURACY_BP) / 100}% of ${GATE_READS_PER_YEAR / 1e6} million, my arithmetic.</span></p>
  </section>

  <div class="stage">
    <section class="night" aria-label="Map of the monitored yards, playing one week of events">
      <div class="night-top">
        <div class="clock" aria-live="off"><span class="c-day"></span><span class="c-time"></span><span class="c-tz">ET</span></div>
        <div class="tally"></div>
        <button class="play" type="button"></button>
      </div>
      <div class="map-wrap"><svg class="map" viewBox="0 0 ${MAP_W} ${MAP_H}" role="group" aria-label="Yards near Birdseye's Mississauga office"></svg>
        <ol class="feed" aria-label="Latest severe or late events"></ol></div>
      <div class="scrub">
        <input type="range" min="${week.start}" max="${week.last}" step="60" aria-label="Time in the week" />
        <div class="ticks">${Array.from({ length: 7 }, (_, i) => `<span>${fmtDay(week.start + i * 86400).slice(0, 3)}</span>`).join('')}</div>
      </div>
      <p class="fine">Mock yards and events. Colours, my mapping to Birdseye's lines:
        <i class="k gate"></i>${ext(SRC.gate, 'GateCORE')} gate and seal
        <i class="k safe"></i>${ext(SRC.safe, 'SafeCORE')} perimeter
        <i class="k yard"></i>${ext(SRC.yard, 'YardCORE')} safety.</p>
    </section>

    <section class="paper" aria-label="Weekly client report">
      <div class="r-head">
        <div>
          <p class="r-kicker">Weekly report · ${weekRange}</p>
          <h2 class="r-site"></h2>
        </div>
        <span class="verdict"></span>
      </div>
      <div class="editor">
        <div class="backdrop" aria-hidden="true"></div>
        <textarea class="r-text" spellcheck="false" aria-label="Report text. Edit it and the check reruns."></textarea>
      </div>
      <p class="r-by"></p>
      <p class="caret-note" aria-live="polite"></p>
      <div class="tries"></div>
      <ul class="flags"></ul>
      <figure class="spread">
        <figcaption></figcaption>
        <svg class="hist" viewBox="0 0 600 150" role="img"></svg>
      </figure>
    </section>
  </div>

  <section class="below" id="six">
    <h2>All ${reports.length} reports</h2>
    <p class="sub"></p>
    <ol class="six"></ol>
  </section>

  <section class="below" id="alert">
    <h2>When a severe event lands</h2>
    <p class="sub">The Slack message and Zoho Desk ticket this event would create. Built from their public API docs. Nothing is sent. Pick another event in the feed above.</p>
    <div class="alert-grid"></div>
  </section>

  <section class="below how" id="how"></section>
</main>
<footer class="foot">Built by Abdallah Safi from Birdseye's public job posting and website. Not made with or for Birdseye.</footer>
`;

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as unknown as T;
const svg = $<SVGSVGElement>('.map');
const textarea = $<HTMLTextAreaElement>('.r-text');
const backdrop = $('.backdrop');
const scrub = $<HTMLInputElement>('.scrub input');
const playBtn = $<HTMLButtonElement>('.play');

// ---------- Map ----------

const NS = 'http://www.w3.org/2000/svg';
const pt = (c: string) => project(CITY[c]);
const hq = project(HQ);
const labelSide: Record<string, 'left' | 'right'> = {
  Brampton: 'left', Mississauga: 'right', Milton: 'left', Vaughan: 'right', Cambridge: 'right', Hamilton: 'left',
};

svg.innerHTML = `
  <path class="lake" d="${lakePath}" />
  <text class="lake-label" text-anchor="end" x="${project(LAKE_LABEL)[0]}" y="${project(LAKE_LABEL)[1]}">Lake Ontario</text>
  ${HIGHWAYS.map((h) => `<path class="hwy" d="${highwayPath(h.path)}" /><text class="hwy-label" x="${project(h.label)[0]}" y="${project(h.label)[1]}">${h.name}</text>`).join('')}
  <g class="links">${ds.contracts.map((c) => `<line x1="${pt(c.city)[0]}" y1="${pt(c.city)[1]}" x2="${hq[0]}" y2="${hq[1]}" />`).join('')}</g>
  <g class="hq" transform="translate(${hq[0]} ${hq[1]})">
    <rect x="-11" y="-11" width="22" height="22" rx="4" />
    <text x="16" y="-14">Birdseye HQ</text>
  </g>
  <g class="fx"></g>
  ${ds.contracts
    .map((c) => {
      const [x, y] = pt(c.city);
      const side = labelSide[c.city];
      const dx = side === 'left' ? -34 : 34;
      const anchor = side === 'left' ? 'end' : 'start';
      return `<g class="site" data-site="${c.siteId}" transform="translate(${x} ${y})" tabindex="0" role="button" aria-label="${esc(c.siteName)}, show its report">
        <circle class="hit" r="44" />
        <circle class="glow" r="18" />
        <circle class="sel" r="27" />
        <circle class="core" r="9" />
        <text class="s-name" x="${dx}" y="-4" text-anchor="${anchor}">${esc(reportFor(c.siteId).short)}</text>
        <text class="s-count" x="${dx}" y="24" text-anchor="${anchor}"></text>
      </g>`;
    })
    .join('')}
`;
const fx = svg.querySelector('.fx') as SVGGElement;
const siteEls = new Map([...svg.querySelectorAll<SVGGElement>('.site')].map((g) => [g.dataset.site as string, g]));
const glow = new Map<string, number>();

const lineOf = (x: TimedEvent) => (x.e.type === 'unauthorized_entry' ? 'safe' : x.e.type === 'safety_incident' ? 'yard' : x.e.type === 'camera_offline' ? 'cam' : 'gate');

function ring(x: TimedEvent) {
  const [cx, cy] = pt(contractOf(x.e.siteId).city);
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', String(cx));
  c.setAttribute('cy', String(cy));
  c.setAttribute('r', x.severe ? '60' : '38');
  c.setAttribute('class', `ring ${lineOf(x)}${x.late ? ' late' : ''}`);
  c.addEventListener('animationend', () => c.remove());
  fx.appendChild(c);
}

/** A report leaving the monitoring office for the client's yard. */
motion.addEventListener('change', () => fx.querySelectorAll('.ring').forEach((r) => r.remove()));
const pulses: { el: SVGCircleElement; to: [number, number]; born: number }[] = [];
function pulse(x: TimedEvent, now: number) {
  const el = document.createElementNS(NS, 'circle');
  el.setAttribute('r', '7');
  el.setAttribute('class', `pulse ${lineOf(x)}`);
  fx.appendChild(el);
  pulses.push({ el, to: pt(contractOf(x.e.siteId).city), born: now });
}

// ---------- Clock ----------

const notable = (x: TimedEvent) => x.severe || x.late;
const notableIdx = week.byReported.map((x, i) => (notable(x) ? i : -1)).filter((i) => i >= 0);
let lastFeedKey = '';
let lastHistKey = '';

function renderClock() {
  const t = state.t;
  const hour = ((t - week.start) % 86400) / 3600;
  const day = (1 - Math.cos((2 * Math.PI * (hour - 1)) / 24)) / 2;
  $('.night').style.setProperty('--day', day.toFixed(3));
  $('.c-day').textContent = fmtDay(t);
  $('.c-time').textContent = fmtTime(t);
  scrub.value = String(t);
  scrub.style.setProperty('--p', `${(100 * (t - week.start)) / (week.last - week.start)}%`);

  const live = liveCounts(week, t);
  let events = 0, severe = 0, late = 0;
  for (const [id, s] of live) {
    events += s.events;
    severe += s.severe;
    late += s.late;
    const el = siteEls.get(id)?.querySelector('.s-count');
    if (el) el.textContent = `${n(s.events)}${s.late ? ` · ${s.late} late` : ''}`;
  }
  for (const [id, g] of siteEls) if (!live.has(id)) (g.querySelector('.s-count') as SVGTextElement).textContent = '0';
  $('.tally').innerHTML = `<b>${n(events)}</b> events <span class="sev"><b>${severe}</b> severe</span> <span class="lt"><b>${late}</b> late</span>`;

  playBtn.innerHTML = state.playing
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.5" height="12" rx="1"/><rect x="9.5" y="2" width="3.5" height="12" rx="1"/></svg>Pause'
    : t >= week.last
      ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2a6 6 0 1 1-5.6 3.9l1.7.7A4.2 4.2 0 1 0 8 3.8V6L4.5 3 8 0z"/></svg>Replay'
      : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2l10 6-10 6z"/></svg>Play';

  const landed = reportedBy(week, t);
  const shown = notableIdx.filter((i) => i < landed).slice(-3).reverse();
  const key = shown.join(',');
  if (key !== lastFeedKey) {
    lastFeedKey = key;
    $('.feed').innerHTML = shown.length
      ? shown.map((i) => feedItem(week.byReported[i])).join('')
      : '<li class="empty">Severe and late reports show up here as the week plays.</li>';
  }
  const histKey = `${state.siteId}:${landed}:${t >= week.last}`;
  if (histKey !== lastHistKey) {
    lastHistKey = histKey;
    renderSpread();
  }
}

function feedItem(x: TimedEvent): string {
  const c = contractOf(x.e.siteId);
  const target = x.severe ? c.severeTargetMinutes : c.routineTargetMinutes;
  const what = x.severe ? EVENT_LABELS[x.e.type] : `Late ${EVENT_LABELS[x.e.type].toLowerCase()} report`;
  return `<li><button type="button" class="${lineOf(x)}${x.late ? ' late' : ''}" data-event="${x.e.id}" data-site="${c.siteId}">
    <span class="f-when">${fmtDay(x.seen).slice(0, 3)} ${fmtTime(x.seen)}</span>
    <span class="f-what"><b>${esc(what)}</b> · ${esc(reportFor(c.siteId).short)}${x.e.notes ? `<span class="f-note">${esc(x.e.notes)}</span>` : ''}</span>
    <span class="f-out">${minutes1(x.e.delaySec)} min <em>${x.late ? `over ${target}` : `under ${target}`}</em></span>
  </button></li>`;
}

// ---------- Playback ----------

const SPEED = (week.last - week.start) / PLAY_SECONDS;
let raf = 0;
let lastNow = 0;

function frame(now: number) {
  const dt = Math.min(now - lastNow, 80) / 1000;
  lastNow = now;
  if (state.playing) {
    const from = state.t;
    state.t = Math.min(week.last, state.t + dt * SPEED);
    for (let i = seenBy(week, from); i < seenBy(week, state.t); i++) {
      const x = week.events[i];
      glow.set(x.e.siteId, Math.min(1, (glow.get(x.e.siteId) ?? 0) + 0.18));
      if (!calm() && (x.severe || x.e.type === 'camera_offline')) ring(x);
    }
    // Reports land later: a severe report travels to the yard, a late one flashes amber.
    for (let i = reportedBy(week, from); i < reportedBy(week, state.t); i++) {
      const x = week.byReported[i];
      if (calm()) continue;
      if (x.severe) pulse(x, now);
      else if (x.late) ring(x);
    }
    if (state.t >= week.last) state.playing = false;
    renderClock();
  }
  for (const [id, g] of glow) {
    const v = g * Math.pow(0.08, dt);
    glow.set(id, v);
    const el = siteEls.get(id)?.querySelector('.glow') as SVGCircleElement | undefined;
    el?.setAttribute('r', (14 + 16 * v).toFixed(1));
    el?.style.setProperty('opacity', (0.12 + 0.3 * v).toFixed(2));
  }
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    const k = Math.min(1, (now - p.born) / 900);
    const e = 1 - Math.pow(1 - k, 3);
    p.el.setAttribute('cx', String(hq[0] + (p.to[0] - hq[0]) * e));
    p.el.setAttribute('cy', String(hq[1] + (p.to[1] - hq[1]) * e));
    p.el.style.opacity = String(1 - k * 0.6);
    if (k >= 1) {
      p.el.remove();
      pulses.splice(i, 1);
    }
  }
  const busy = state.playing || pulses.length || [...glow.values()].some((v) => v > 0.01);
  raf = busy ? requestAnimationFrame(frame) : 0;
}

function kick() {
  if (!raf) {
    lastNow = performance.now();
    raf = requestAnimationFrame(frame);
  }
}

playBtn.addEventListener('click', () => {
  if (state.playing) state.playing = false;
  else {
    if (state.t >= week.last) state.t = week.start;
    state.playing = true;
    kick();
  }
  renderClock();
});
scrub.addEventListener('input', () => {
  state.playing = false;
  state.t = Number(scrub.value);
  renderClock();
});

// ---------- Site selection ----------

function selectSite(siteId: string) {
  state.siteId = siteId;
  for (const [id, g] of siteEls) g.classList.toggle('is-selected', id === siteId);
  renderReport(true);
  lastHistKey = '';
  renderClock();
  renderSix();
  const r = reportFor(siteId);
  const own = week.events.filter((x) => x.e.siteId === siteId && x.severe);
  if (!own.some((x) => x.e.id === state.alertId)) {
    const worst = [...own].sort((a, b) => secondsOver(b.e, r.contract) - secondsOver(a.e, r.contract))[0];
    state.alertId = worst?.e.id ?? state.alertId;
    renderAlert();
  }
}
const narrow = matchMedia('(max-width: 960px)');
const scrollToEl = (el: Element) => el.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
svg.addEventListener('click', (ev) => {
  const g = (ev.target as Element).closest('.site') as SVGGElement | null;
  if (!g) return;
  selectSite(g.dataset.site as string);
  // On a phone the report sits under the map; take the visitor to it.
  if (narrow.matches) scrollToEl($('.paper'));
});
svg.addEventListener('keydown', (ev) => {
  const g = (ev.target as Element).closest('.site') as SVGGElement | null;
  if (g && (ev.key === 'Enter' || ev.key === ' ')) {
    ev.preventDefault();
    selectSite(g.dataset.site as string);
  }
});
$('.feed').addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest('button');
  if (!b) return;
  // Select the yard first: selecting picks a default alert, and the clicked event must win.
  if (b.dataset.site !== state.siteId) selectSite(b.dataset.site as string);
  state.alertId = b.dataset.event as string;
  renderAlert();
  scrollToEl($('#alert'));
});

// ---------- Report ----------

let current: CheckResult = reports[0].originalResult;

function marks(text: string, r: CheckResult): string {
  type Span = { start: number; end: number; cls: string };
  const spans: Span[] = [
    ...r.claims.filter((c) => c.start >= 0).map((c) => ({ start: c.start, end: c.end, cls: !c.ok ? 'bad' : c.weak ? 'weak' : 'ok' })),
    ...r.unchecked.map((s) => ({ start: s.start, end: s.end, cls: 'skip' })),
  ].sort((a, b) => a.start - b.start);
  let out = '';
  let i = 0;
  for (const s of spans) {
    if (s.start < i) continue;
    out += esc(text.slice(i, s.start)) + `<mark class="${s.cls}">${esc(text.slice(s.start, s.end))}</mark>`;
    i = s.end;
  }
  return out + esc(text.slice(i)) + (text.endsWith('\n') || text === '' ? ' ' : '');
}

function fitEditor() {
  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function renderReport(fromSelect = false) {
  const r = reportFor(state.siteId);
  const text = textOf(state.siteId);
  current = checkDraft(text, r.facts, sites);
  const edited = text !== r.original;

  $('.r-site').textContent = r.contract.siteName;
  if (fromSelect || textarea.value !== text) textarea.value = text;
  backdrop.innerHTML = marks(text, current);
  fitEditor();

  const empty = text.trim() === '';
  const wrong = current.problems.length;
  const v = $('.verdict');
  v.className = `verdict ${empty ? 'empty' : current.verdict}`;
  v.textContent = empty ? 'Nothing to check' : wrong ? `${wrong} wrong` : current.verdict === 'review' ? 'Needs a read' : 'Matches the log';
  textarea.placeholder = `Write a sentence with a number, like: ${r.contract.siteName} had ${r.facts.events_by_type.seal_check} seal checks this week.`;

  const NAMES: Record<string, string> = {
    p90_minutes_to_report: 'a p90 of', median_minutes_to_report: 'a median of', minutes_to_report: 'a report time of',
  };
  const given = r.changes
    .map((line) => /^(.*): (.*) -> (.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, path, was, now]) => {
      const key = path.split('.').pop() as string;
      const unit = key.includes('minutes') ? ' min' : '';
      return `${NAMES[key] ?? `${key.replace(/_/g, ' ')} of`} ${was}${unit}; the log gives ${now}${unit}`;
    });
  $('.r-by').innerHTML = edited
    ? 'Your edit, checked in this browser against the event log.'
    : `Drafted by Claude (${esc(ai.model)}), saved unedited.${given.length ? ` <span class="given">An earlier build of these metrics gave Claude ${esc(given.join('; '))}.</span>` : ''}`;

  triesCache = empty ? [] : suggestEdits(text, r.facts, sites, !edited);
  const tries = triesCache
    .map((e, i) => `<button type="button" class="try-btn ${e.kind}" data-try="${i}">${esc(e.label)}</button>`)
    .join('');
  $('.tries').innerHTML =
    tries +
    (edited ? '<button type="button" class="try-btn reset" data-reset>Back to Claude\'s draft</button>' : '') +
    '<button type="button" class="try-btn own" data-own>Write your own</button>';

  const flags = empty ? [] : [
    ...current.problems.map((p) => ({ start: p.start, text: p.text, why: p.detail, cls: 'bad' })),
    ...current.unchecked.map((s) => ({ start: s.start, text: s.text, why: `not checked: ${s.why}`, cls: 'skip' })),
  ].sort((a, b) => a.start - b.start);
  $('.flags').innerHTML = flags
    .map((f) =>
      f.start < 0
        ? `<li class="${f.cls}">${esc(f.why)}</li>`
        : `<li class="${f.cls}"><button type="button" data-pos="${f.start}">${esc(f.text)}</button> ${esc(f.why)}</li>`,
    )
    .join('');
  noteCaret();
}
let triesCache: ReturnType<typeof suggestEdits> = [];

function noteCaret() {
  const pos = document.activeElement === textarea ? textarea.selectionStart : -1;
  const hit =
    pos >= 0
      ? current.claims.find((c) => c.start >= 0 && pos >= c.start && pos <= c.end) ??
        current.unchecked.find((s) => pos >= s.start && pos <= s.end)
      : undefined;
  const note = $('.caret-note');
  if (hit) {
    const ok = 'ok' in hit ? hit.ok : undefined;
    note.className = `caret-note ${ok === undefined ? 'skip' : ok ? 'ok' : 'bad'}`;
    note.innerHTML = `<b>${esc(hit.text)}</b> ${esc('detail' in hit ? hit.detail : `not checked: ${hit.why}`)}`;
  } else {
    note.className = 'caret-note';
    note.textContent = textarea.value.trim()
      ? `${current.claims.length} claims checked. Click any marked number to see what the log says.`
      : 'Type a sentence with a number in it. The check runs as you type.';
  }
}

textarea.addEventListener('input', () => {
  state.texts.set(state.siteId, textarea.value);
  renderReport();
  renderSix();
});
for (const ev of ['click', 'keyup', 'select', 'focus']) textarea.addEventListener(ev, noteCaret);
window.addEventListener('resize', fitEditor);
// The report's serif loads after first paint; size the box again once it has.
void document.fonts?.ready.then(fitEditor);

$('.tries').addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest('button');
  if (!b) return;
  if (b.dataset.reset !== undefined) state.texts.delete(state.siteId);
  else if (b.dataset.own !== undefined) state.texts.set(state.siteId, '');
  else state.texts.set(state.siteId, triesCache[Number(b.dataset.try)].text);
  renderReport(true);
  renderSix();
  if (b.dataset.own !== undefined) textarea.focus();
});
$('.flags').addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest('button');
  if (!b) return;
  const pos = Number(b.dataset.pos);
  const claim = [...current.claims, ...current.unchecked].find((c) => c.start === pos);
  textarea.focus();
  textarea.setSelectionRange(pos, claim ? claim.end : pos);
  noteCaret();
});

// ---------- Report-time spread ----------

function renderSpread() {
  const r = reportFor(state.siteId);
  const full = routineSpread(week, state.siteId, week.last);
  const now = routineSpread(week, state.siteId, state.t);
  const p90Full = full.p90Sec ?? 60;
  const maxSec = Math.max(240, Math.ceil((p90Full * 1.7) / 60) * 60);
  const BIN = 15;
  const peak = Math.max(1, ...histogram(full.delays, BIN, maxSec));
  const bins = histogram(now.delays, BIN, maxSec);
  const W = 600, H = 150, top = 20, base = 120;
  const x = (sec: number) => (Math.min(sec, maxSec) / maxSec) * W;
  const bw = W / bins.length;
  const target = r.contract.routineTargetMinutes * 60;
  const p90 = now.p90Sec;
  const med = now.medianSec;

  let s = '';
  if (p90 !== null) s += `<rect class="tail" x="${x(p90)}" y="${top - 6}" width="${W - x(p90)}" height="${base - top + 6}" />`;
  s += bins
    .map((c, i) => {
      const h = ((base - top) * c) / peak;
      return `<rect class="bar${p90 !== null && i * BIN >= p90 ? ' slow' : ''}" x="${(i * bw + 1).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" />`;
    })
    .join('');
  for (let m = 0; m <= maxSec / 60; m++) s += `<text class="tick" x="${Math.min(x(m * 60), W - 10)}" y="${H - 8}">${m === maxSec / 60 ? `${m}+` : m}</text>`;
  if (med !== null) s += `<line class="m-line" x1="${x(med)}" x2="${x(med)}" y1="${top - 6}" y2="${base}" /><text class="m-label" x="${x(med) - 4}" y="${top - 8}" text-anchor="end">median ${minutes1(med)}</text>`;
  if (p90 !== null) s += `<line class="p-line" x1="${x(p90)}" x2="${x(p90)}" y1="${top - 6}" y2="${base}" /><text class="p-label" x="${x(p90) + 4}" y="${top - 8}">p90 ${minutes1(p90)}</text><text class="tail-label" x="${x(p90) + 8}" y="${top + 14}">slowest 10%</text>`;
  if (target <= maxSec) s += `<line class="t-line" x1="${x(target)}" x2="${x(target)}" y1="${top}" y2="${base}" />`;
  const svgEl = $<SVGSVGElement>('.hist');
  svgEl.innerHTML = s;
  svgEl.setAttribute('aria-label', `Histogram of ${now.delays.length} routine report times in minutes`);

  const cap = $('.spread figcaption');
  cap.innerHTML =
    p90 === null
      ? 'Routine report times fill in here as the week plays.'
      : `<b>${n(now.delays.length)}</b> routine reports${state.t < week.last ? ' landed so far' : ' this week'}, minutes from seen to reported. 90% landed within <b>${p90} seconds</b> (${minutes1(p90)} min), so the slowest 10% took <b>${p90} seconds or more</b>. The contract target is ${r.contract.routineTargetMinutes} min${target > maxSec ? ', off this chart to the right' : ''}.`;
}

// ---------- All six ----------

function renderSix() {
  const results = reports
    .filter((r) => textOf(r.contract.siteId).trim() !== '')
    .map((r) => ({ r, res: checkDraft(textOf(r.contract.siteId), r.facts, sites) }));
  const blank = reports.length - results.length;
  const claims = results.reduce((k, x) => k + x.res.claims.length, 0);
  const wrong = results.reduce((k, x) => k + x.res.problems.length, 0);
  const skipped = results.reduce((k, x) => k + x.res.unchecked.length, 0);
  const edited = results.filter((x) => textOf(x.r.contract.siteId) !== x.r.original).length;
  $('#six .sub').textContent = `${n(claims)} numbers, dates and site names checked across ${results.length} reports: ${wrong} wrong, ${skipped} the check could not tie to a fact.${edited ? ` Includes your edits to ${edited}.` : ''}${blank ? ` ${blank} cleared, not counted.` : ''}`;
  $('.six').innerHTML = reports
    .map((r) => {
      const res = results.find((x) => x.r === r)?.res;
      const [cls, verdict, why] = !res
        ? ['empty', 'Empty', 'Cleared. Write your own or go back to the draft.']
        : [
            res.verdict,
            res.problems.length ? `${res.problems.length} wrong` : res.verdict === 'review' ? 'Needs a read' : 'Matches',
            res.problems[0]?.detail ?? res.unchecked[0]?.why ?? `${res.claims.length} claims, all match`,
          ];
      return `<li><button type="button" data-site="${r.contract.siteId}" class="${cls}${r.contract.siteId === state.siteId ? ' is-selected' : ''}">
      <span class="six-name">${esc(r.contract.siteName)}</span>
      <span class="six-v">${verdict}</span>
      <span class="six-why">${esc(why)}</span>
    </button></li>`;
    })
    .join('');
}
$('.six').addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest('button');
  if (!b) return;
  const id = b.dataset.site as string;
  selectSite(id);
  // The list was redrawn; keep keyboard focus on the same entry.
  ($(`.six button[data-site="${id}"]`) as HTMLButtonElement).focus({ preventScroll: true });
  scrollToEl($(narrow.matches ? '.paper' : '.stage'));
});

// ---------- Alert ----------

const mrkdwn = (s: string) => esc(s).replace(/\*([^*]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
type Block = { type: string; text?: { text: string }; fields?: { text: string }[]; elements?: { text: string | { text: string } }[] };

function renderAlert() {
  const x = week.events.find((w) => w.e.id === state.alertId);
  if (!x) return;
  const c = contractOf(x.e.siteId);
  const a = ds.accountFor(c);
  const slack = slackAlert(x.e, c, a);
  const t = zohoDeskTicket(x.e, c, a);
  const blocks = (slack.blocks as Block[])
    .map((b) => {
      if (b.type === 'header') return `<div class="s-header">${esc(b.text?.text)}</div>`;
      if (b.type === 'section')
        return `${b.text ? `<p>${mrkdwn(b.text.text)}</p>` : ''}${b.fields ? `<div class="s-fields">${b.fields.map((f) => `<div>${mrkdwn(f.text)}</div>`).join('')}</div>` : ''}`;
      if (b.type === 'context') return `<div class="s-context">${(b.elements ?? []).map((e) => mrkdwn(String(e.text))).join(' ')}</div>`;
      if (b.type === 'actions') return `<div class="s-actions">${(b.elements ?? []).map((e) => `<span>${esc(typeof e.text === 'string' ? e.text : e.text.text)}</span>`).join('')}</div>`;
      return '';
    })
    .join('');
  $('.alert-grid').innerHTML = `
    <div class="pane">
      <p class="pane-k">Slack · chat.postMessage · ${esc(slack.channel)}</p>
      <div class="slack"><div class="s-app"><span class="s-av" aria-hidden="true"></span><b>Yard alerts</b><span class="s-tag">APP</span></div>${blocks}</div>
      <details><summary>Request body</summary><pre>${esc(JSON.stringify(slack, null, 2))}</pre></details>
    </div>
    <div class="pane">
      <p class="pane-k">Zoho Desk · POST /api/v1/tickets</p>
      <div class="desk">
        <div class="d-row"><span class="d-pri">${esc(t.priority)}</span><span>${esc(t.status)}</span><span class="d-muted">${esc(t.category)} · ${esc(t.subCategory)}</span></div>
        <h3>${esc(t.subject)}</h3>
        <p>${esc(t.description).replace(/\n/g, '<br>')}</p>
        <dl>${Object.entries(t.cf).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      </div>
      <details><summary>Request body</summary><pre>${esc(JSON.stringify(t, null, 2))}</pre></details>
    </div>`;
}

// ---------- How it works ----------

const rejected = ds.rejected.map((r) => `line ${r.line} (${esc(r.eventId)}): ${esc(r.reason)}`).join('; ');
$('#how').innerHTML = `
  <h2>How it works</h2>
  <div class="how-grid">
    <div>
      <h3>The data</h3>
      <p>${ds.contracts.length} mock yards in real cities, ${n(ds.events.length)} mock events over ${(Date.parse(FULL_PERIOD.end) - Date.parse(FULL_PERIOD.start)) / 86400000 + 1} days from a seeded generator, contract targets per yard, and account records shaped like a Zoho CRM response. The map plays the week the reports cover, ${weekRange}. ${ds.rejected.length} broken rows in the sheet are skipped, not guessed: ${rejected}.</p>
    </div>
    <div>
      <h3>The AI step</h3>
      <p>Claude got each yard's computed facts as JSON and wrote the client summary, once, offline, with the Claude Code CLI. The ${reports.length} drafts are saved as returned and never edited. The page never calls a model.</p>
    </div>
    <div>
      <h3>The check</h3>
      <p>Plain TypeScript, run in your browser. It reads every number, date, time and site name, works out what each one claims from the words around it (a median, a seal check count, one event's report time), and compares it with that figure from the log. It also checks which way a p90 sentence points. A number it can't tie to a fact is listed, never passed. ${ext(REPO + '#how-the-check-works', 'Rules and known limits')}.</p>
    </div>
  </div>`;

// ---------- Start ----------

for (const [id, g] of siteEls) g.classList.toggle('is-selected', id === state.siteId);
selectSite(state.siteId);
renderClock();
if (state.playing) kick();
