// Generates the mock data in data/. Same seed, same files.
// Run: npm run gen-data
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Contract, EventType } from '../src/lib/types.ts';

const SEED = 20261209;
const START = { y: 2026, m: 11, d: 23 }; // Monday
const DAYS = 14;
const out = (name: string) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
const int = (lo: number, hi: number) => Math.floor(between(lo, hi + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const poisson = (lambda: number) => {
  let k = 0;
  let p = Math.exp(-lambda);
  let s = p;
  const u = rand();
  while (u > s) {
    k++;
    p *= lambda / k;
    s += p;
  }
  return k;
};

interface Profile {
  contract: Contract;
  client: string;
  owner: string;
  tier: string;
  gateBase: number;
  routineMedian: number;
  severeMedian: number;
  /** Multiplier on report delay between 00:00 and 05:59. */
  night: number;
  cameraRate: [number, number];
  cameras: string[];
}

const site = (
  siteId: string,
  siteName: string,
  city: string,
  severeTargetMinutes: number,
  routineTargetMinutes: number,
): Contract => ({
  siteId,
  siteName,
  city,
  zohoAccountId: `57250000000${siteId.slice(1).padStart(2, '0')}4021`,
  severeTargetMinutes,
  routineTargetMinutes,
  summaryCadence: 'weekly',
});

const PROFILES: Profile[] = [
  { contract: site('S1', 'Kestrel Brampton DC', 'Brampton', 3, 10), client: 'Kestrel Freight', owner: 'Dana Whitlock', tier: 'Gate + Perimeter', gateBase: 30, routineMedian: 1.3, severeMedian: 1.6, night: 1.2, cameraRate: [0.3, 0.3], cameras: ['CAM-01 Main gate', 'CAM-02 Outbound lane', 'CAM-05 East fence', 'CAM-08 Trailer row C'] },
  { contract: site('S2', 'Lakeshore Mississauga Cold Store', 'Mississauga', 5, 15), client: 'Lakeshore Cold Storage', owner: 'Priya Natarajan', tier: 'Gate', gateBase: 22, routineMedian: 1.8, severeMedian: 2.2, night: 1.3, cameraRate: [0.2, 0.2], cameras: ['CAM-01 Gate A', 'CAM-03 Reefer dock', 'CAM-04 South fence'] },
  { contract: site('S3', 'Ironwood Milton Yard', 'Milton', 3, 10), client: 'Ironwood Cartage', owner: 'Dana Whitlock', tier: 'Gate + Perimeter', gateBase: 16, routineMedian: 1.5, severeMedian: 1.8, night: 2.6, cameraRate: [0.3, 0.4], cameras: ['CAM-01 Gatehouse', 'CAM-02 Scale lane', 'CAM-06 West lot', 'CAM-07 Fuel island'] },
  { contract: site('S4', 'Bluewater Vaughan Terminal', 'Vaughan', 5, 15), client: 'Bluewater Distribution', owner: 'Marco Bellini', tier: 'Full yard', gateBase: 26, routineMedian: 1.4, severeMedian: 2.0, night: 1.2, cameraRate: [0.3, 0.3], cameras: ['CAM-01 Inbound gate', 'CAM-02 Outbound gate', 'CAM-09 Drop yard', 'CAM-11 North fence'] },
  { contract: site('S5', 'Granite Line Cambridge Yard', 'Cambridge', 5, 10), client: 'Granite Line Transport', owner: 'Priya Natarajan', tier: 'Gate', gateBase: 12, routineMedian: 1.2, severeMedian: 1.5, night: 1.1, cameraRate: [0.15, 0.15], cameras: ['CAM-01 Gate', 'CAM-02 Yard overview'] },
  { contract: site('S6', 'Harbourview Hamilton Yard', 'Hamilton', 3, 15), client: 'Harbourview Logistics', owner: 'Marco Bellini', tier: 'Full yard', gateBase: 20, routineMedian: 2.0, severeMedian: 2.4, night: 1.4, cameraRate: [0.3, 1.2], cameras: ['CAM-01 Port gate', 'CAM-03 Container stack', 'CAM-04 Rail spur', 'CAM-05 Perimeter east'] },
];

const UNAUTHORIZED_NOTES = [
  'Person on foot at the fence line, audio warning issued, left the property',
  'Vehicle entered behind a truck without a check-in, driver turned back at the gatehouse',
  'Two people near trailer row, audio warning issued, police called',
  'Person climbing the fence, audio warning issued, client supervisor called',
];
const SAFETY_NOTES = [
  'Forklift and pedestrian near miss at the dock, supervisor notified',
  'Driver walking in the live lane without a vest, yard jockey stopped',
  'Spill near the fuel island, site lead called',
  'Trailer moved with the dock door open, driver stopped by radio',
];

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(day: number, minutes: number): string {
  const base = Date.UTC(START.y, START.m - 1, START.d + day);
  const t = new Date(base + Math.round(minutes * 60) * 1000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(
    t.getUTCMinutes(),
  )}:${pad(t.getUTCSeconds())}`;
}

interface Row {
  siteId: string;
  type: EventType;
  day: number;
  seenMin: number;
  delayMin: number | null;
  camera: string;
  agent: string;
  notes: string;
}

function delay(median: number, minuteOfDay: number, p: Profile): number {
  let d = median * Math.exp(0.55 * normal());
  if (minuteOfDay < 360) d *= p.night;
  if (rand() < 0.03) d *= between(3, 5);
  return Math.max(0.2, d);
}

const daytime = () => (rand() < 0.85 ? between(5 * 60, 22 * 60) : between(0, 24 * 60));
const nighttime = () => (rand() < 0.75 ? (between(20 * 60, 29 * 60) % (24 * 60)) : between(0, 24 * 60));

const rows: Row[] = [];
for (const p of PROFILES) {
  const gateCams = p.cameras.filter((c) => /gate|lane|dock/i.test(c));
  const agents = Array.from({ length: 4 }, () => `AG-${int(101, 199)}`);
  const add = (type: EventType, day: number, seenMin: number, median: number, notes = '') =>
    rows.push({
      siteId: p.contract.siteId,
      type,
      day,
      seenMin,
      delayMin: delay(median, seenMin, p),
      camera: pick(type.startsWith('gate') || type === 'seal_check' ? gateCams : p.cameras),
      agent: pick(agents),
      notes,
    });
  for (let day = 0; day < DAYS; day++) {
    const weekend = day % 7 >= 5;
    const volume = Math.round(p.gateBase * (weekend ? 0.45 : 1) * between(0.8, 1.2));
    for (let i = 0; i < volume; i++) add('gate_in', day, daytime(), p.routineMedian);
    const outs = Math.max(0, volume + int(-3, 3));
    for (let i = 0; i < outs; i++) {
      const t = daytime();
      add('gate_out', day, t, p.routineMedian);
      if (rand() < 0.4) add('seal_check', day, Math.min(t + between(0.5, 4), 24 * 60 - 1), p.routineMedian * 1.6);
    }
    for (let i = poisson(p.cameraRate[day < 7 ? 0 : 1]); i > 0; i--) add('camera_offline', day, between(0, 24 * 60), p.routineMedian * 2.5);
    for (let i = poisson(0.2); i > 0; i--) add('unauthorized_entry', day, nighttime(), p.severeMedian, pick(UNAUTHORIZED_NOTES));
    for (let i = poisson(0.12); i > 0; i--) add('safety_incident', day, daytime(), p.severeMedian, pick(SAFETY_NOTES));
  }
}

// Two rows with the kind of mistakes a hand-kept sheet picks up. The dashboard should skip them and say why.
const gateRows = rows.filter((r) => r.type === 'gate_in');
gateRows[40].delayMin = null; // reported_at left blank
gateRows[400].delayMin = -58; // reported an hour "before" it was seen

rows.sort((a, b) => a.day - b.day || a.seenMin - b.seenMin || a.siteId.localeCompare(b.siteId));
const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const csv = [
  'event_id,site_id,event_type,seen_at,reported_at,camera,agent_id,notes',
  ...rows.map((r, i) =>
    [
      `EV-${String(i + 1).padStart(5, '0')}`,
      r.siteId,
      r.type,
      stamp(r.day, r.seenMin),
      r.delayMin === null ? '' : stamp(r.day, r.seenMin + r.delayMin),
      r.camera,
      r.agent,
      q(r.notes),
    ].join(','),
  ),
].join('\n');
writeFileSync(out('events.csv'), csv + '\n');

writeFileSync(out('contracts.json'), JSON.stringify(PROFILES.map((p) => p.contract), null, 2) + '\n');

// Shaped like a Zoho CRM v2 GET /crm/v2/Accounts response. Contract_Tier and Ops_Contact_Email are custom fields.
const owners: Record<string, string> = {};
const zoho = {
  data: PROFILES.map((p, i) => {
    owners[p.owner] ??= `57250000000${String(Object.keys(owners).length + 1).padStart(2, '0')}0001`;
    const slug = p.client.toLowerCase().replace(/[^a-z]+/g, '-');
    const owner = { name: p.owner, id: owners[p.owner], email: `${p.owner.split(' ')[0].toLowerCase()}@example.com` };
    return {
      Owner: owner,
      id: p.contract.zohoAccountId,
      Account_Name: p.client,
      Account_Number: `ACC-${1040 + i * 7}`,
      Account_Type: 'Customer',
      Industry: 'Transportation',
      Billing_City: p.contract.city,
      Billing_State: 'ON',
      Billing_Country: 'Canada',
      Phone: `555-01${pad(10 + i)}`,
      Website: `https://${slug}.example.com`,
      Contract_Tier: p.tier,
      Ops_Contact_Email: `yard-ops@${slug}.example.com`,
      Created_Time: `2025-0${3 + i}-1${i}T09:30:00-05:00`,
      Modified_Time: '2026-12-01T14:05:00-05:00',
      Created_By: owner,
      Modified_By: owner,
      $approved: true,
      $editable: true,
    };
  }),
  info: { call: false, per_page: 200, count: PROFILES.length, page: 1, email: false, more_records: false },
};
writeFileSync(out('zoho-accounts.json'), JSON.stringify(zoho, null, 2) + '\n');

console.log(`Wrote ${rows.length} events, ${PROFILES.length} contracts, ${zoho.data.length} accounts (seed ${SEED}).`);
