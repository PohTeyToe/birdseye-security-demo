import { parseEvents } from './csv.ts';
import type { Contract, DateRange, ZohoAccount, ZohoAccountsResponse } from './types.ts';

export const WEEKS: DateRange[] = [
  { start: '2026-11-23', end: '2026-11-29' },
  { start: '2026-11-30', end: '2026-12-06' },
];
export const FULL_PERIOD: DateRange = { start: WEEKS[0].start, end: WEEKS[1].end };
/** The weekly customer summaries cover the latest full week. */
export const SUMMARY_WEEK = WEEKS[1];

export interface Dataset {
  events: ReturnType<typeof parseEvents>['events'];
  rejected: ReturnType<typeof parseEvents>['rejected'];
  contracts: Contract[];
  accounts: ZohoAccount[];
  accountFor: (c: Contract) => ZohoAccount;
}

/** Joins the three mock sources. Throws if a contract points at an account the CRM response lacks. */
export function loadDataset(eventsCsv: string, contracts: Contract[], zoho: ZohoAccountsResponse): Dataset {
  const { events, rejected } = parseEvents(eventsCsv);
  const byId = new Map(zoho.data.map((a) => [a.id, a]));
  for (const c of contracts) {
    if (!byId.has(c.zohoAccountId)) throw new Error(`No Zoho account ${c.zohoAccountId} for ${c.siteName}`);
  }
  return {
    events,
    rejected,
    contracts,
    accounts: zoho.data,
    accountFor: (c) => byId.get(c.zohoAccountId) as ZohoAccount,
  };
}
