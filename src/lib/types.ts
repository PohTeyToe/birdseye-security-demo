export const EVENT_TYPES = [
  'gate_in',
  'gate_out',
  'seal_check',
  'unauthorized_entry',
  'safety_incident',
  'camera_offline',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export const SEVERE_TYPES: readonly EventType[] = ['unauthorized_entry', 'safety_incident'];

export const EVENT_LABELS: Record<EventType, string> = {
  gate_in: 'Gate in',
  gate_out: 'Gate out',
  seal_check: 'Seal check',
  unauthorized_entry: 'Unauthorized entry',
  safety_incident: 'Safety incident',
  camera_offline: 'Camera offline',
};

export interface MonitoringEvent {
  id: string;
  siteId: string;
  type: EventType;
  /** Local Eastern time as written in the sheet, "YYYY-MM-DD HH:MM:SS". */
  seenAt: string;
  reportedAt: string;
  /** Whole seconds from seen to reported. */
  delaySec: number;
  camera: string;
  agentId: string;
  notes: string;
}

export interface Contract {
  siteId: string;
  siteName: string;
  city: string;
  zohoAccountId: string;
  severeTargetMinutes: number;
  routineTargetMinutes: number;
  summaryCadence: 'weekly';
}

/** One record from a Zoho CRM v2 GET /crm/v2/Accounts response (mock). */
export interface ZohoAccount {
  id: string;
  Account_Name: string;
  Account_Number: string;
  Owner: { name: string; id: string; email: string };
  Billing_City: string;
  Contract_Tier: string;
  Ops_Contact_Email: string;
  [key: string]: unknown;
}

export interface ZohoAccountsResponse {
  data: ZohoAccount[];
  info: { per_page: number; count: number; page: number; more_records: boolean; [key: string]: unknown };
}

export interface DateRange {
  /** Inclusive, "YYYY-MM-DD". */
  start: string;
  /** Inclusive, "YYYY-MM-DD". */
  end: string;
}

export const isSevere = (t: EventType): boolean => SEVERE_TYPES.includes(t);
