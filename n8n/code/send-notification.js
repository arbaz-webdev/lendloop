// Workflow 1 · "Send notification (mock email)"
// MOCK: logs the email instead of sending it. To go live, replace this node with a
// Send Email / Gmail / Slack / Discord node using {{$json.to}}, {{$json.subject}}, {{$json.text}}
// (credentials live in n8n's credential store, never in this JSON).
//
// Idempotency: Convex retries reuse the same eventId, so remember recent ids in
// workflow static data and skip duplicates (static data persists for active workflows).
const seen = $getWorkflowStaticData('global');
seen.eventIds = seen.eventIds || [];

const { eventId, to, subject, text } = $json;
if (seen.eventIds.includes(eventId)) {
  return { json: { eventId, status: 'duplicate' } };
}

if (!to) throw new Error(`No recipient email for event ${eventId}`);

// Don't log full addresses: mask the local part.
const masked = to.replace(/^(.).*(@.*)$/, '$1***$2');
console.log(`[LendLoop mock email] to=${masked} subject="${subject}"\n${text}`);

seen.eventIds.push(eventId);
if (seen.eventIds.length > 500) seen.eventIds = seen.eventIds.slice(-500);

return { json: { eventId, status: 'sent', channel: 'email-mock' } };
