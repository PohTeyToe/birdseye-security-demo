import { minutes1, missedTarget, targetFor } from './metrics.ts';
import { EVENT_LABELS, type Contract, type MonitoringEvent, type ZohoAccount } from './types.ts';

/**
 * Builds the messages a severe event would trigger. Nothing here sends anything.
 * Slack: chat.postMessage body with Block Kit blocks. https://docs.slack.dev/reference/methods/chat.postMessage
 * Zoho Desk: POST /api/v1/tickets body. https://desk.zoho.com/DeskAPIDocument#Tickets#Tickets_Createaticket
 */

export const SLACK_CHANNEL = '#yard-alerts-mock';

/** Sheet time "2026-12-02 01:47:10" (Eastern, UTC-5 for this whole period) to ISO UTC. */
export function sheetTimeToIsoUtc(ts: string): string {
  const [d, t] = ts.split(' ');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi, s] = t.split(':').map(Number);
  return new Date(Date.UTC(y, mo - 1, da, h + 5, mi, s)).toISOString();
}

export function slackAlert(e: MonitoringEvent, c: Contract, a: ZohoAccount) {
  const late = missedTarget(e, c);
  const label = EVENT_LABELS[e.type];
  const mins = minutes1(e.delaySec);
  return {
    channel: SLACK_CHANNEL,
    text: `${label} at ${c.siteName}, seen ${e.seenAt} ET`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: `${label} at ${c.siteName}` } },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: e.notes ? `*Agent note:* ${e.notes}` : '*Agent note:* none' },
        fields: [
          { type: 'mrkdwn', text: `*Client*\n${a.Account_Name}` },
          { type: 'mrkdwn', text: `*Camera*\n${e.camera}` },
          { type: 'mrkdwn', text: `*Seen*\n${e.seenAt} ET` },
          { type: 'mrkdwn', text: `*Reported*\n${e.reportedAt} ET` },
          { type: 'mrkdwn', text: `*Time to report*\n${mins} min (target ${targetFor(e, c)} min)` },
          { type: 'mrkdwn', text: `*Status*\n${late ? 'Missed target' : 'Within target'}` },
        ],
      },
      {
        type: 'context',
        elements: [
          { type: 'mrkdwn', text: `Event ${e.id} · agent ${e.agentId} · account owner ${a.Owner.name}` },
        ],
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Open event' },
            url: `https://ops.example.com/events/${e.id}`,
            action_id: 'open_event',
          },
        ],
      },
    ],
  };
}

export function zohoDeskTicket(e: MonitoringEvent, c: Contract, a: ZohoAccount) {
  const late = missedTarget(e, c);
  const label = EVENT_LABELS[e.type];
  const mins = minutes1(e.delaySec);
  const due = new Date(Date.parse(sheetTimeToIsoUtc(e.reportedAt)) + 24 * 3600 * 1000).toISOString();
  return {
    subject: `${label} at ${c.siteName} (${e.seenAt.slice(0, 16)} ET)`,
    departmentId: '100000000000001',
    contact: { lastName: `${a.Account_Name} operations`, email: a.Ops_Contact_Email },
    priority: 'High',
    status: 'Open',
    channel: 'Web',
    classification: 'Problem',
    category: 'Security event',
    subCategory: label,
    dueDate: due,
    description: [
      `${label} seen at ${e.seenAt} ET on ${e.camera}.`,
      `Reported to the client at ${e.reportedAt} ET, ${mins} min after it was seen (target ${targetFor(e, c)} min).`,
      e.notes ? `Agent note: ${e.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    cf: {
      cf_site_id: c.siteId,
      cf_event_id: e.id,
      cf_zoho_crm_account_id: a.id,
      cf_minutes_to_report: String(mins),
      cf_within_target: late ? 'No' : 'Yes',
    },
  };
}
