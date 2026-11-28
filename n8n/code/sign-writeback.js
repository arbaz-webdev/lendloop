// Workflow 2 · "Sign write-back" — runs once per reminder.
// The idempotencyKey (overdue:<loanId>:<YYYY-MM-DD>) comes from Convex, so retries of
// this call — or a second run of the workflow on the same day — never double-log.
const crypto = require('crypto');

const secret = $env.CONVEX_HMAC_SECRET;
if (!secret) throw new Error('CONVEX_HMAC_SECRET is not set in the n8n environment');

const rawBody = JSON.stringify({
  idempotencyKey: $json.idempotencyKey,
  loanId: $json.loanId,
  status: $json.status,
  channel: $json.channel,
});
const timestamp = String(Math.floor(Date.now() / 1000));
const signature =
  'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

return { json: { rawBody, timestamp, signature } };
