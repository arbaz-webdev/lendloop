// Workflow 1 · "Verify HMAC signature"
// Verifies that the webhook really came from Convex and wasn't altered or replayed.
// Signature = "sha256=" + HMAC_SHA256(N8N_HMAC_SECRET, `${timestamp}.${rawBody}`)
const crypto = require('crypto');

const secret = $env.N8N_HMAC_SECRET;
if (!secret) throw new Error('N8N_HMAC_SECRET is not set in the n8n environment');

const item = $input.first();
const headers = item.json.headers || {};
const timestamp = String(headers['x-lendloop-timestamp'] || '');
const signature = String(headers['x-lendloop-signature'] || '');

// Prefer the exact raw bytes (Webhook node "Raw Body" option); fall back to
// re-serialising the parsed body, which is byte-identical for Convex's JSON.stringify output.
let rawBody = null;
try {
  if (item.binary && item.binary.data) {
    rawBody = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');
  }
} catch (e) {
  rawBody = null;
}
if (!rawBody) rawBody = JSON.stringify(item.json.body);

const now = Math.floor(Date.now() / 1000);
const fresh = /^\d{1,12}$/.test(timestamp) && Math.abs(now - Number(timestamp)) <= 300;
const expected =
  'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
const valid =
  fresh &&
  signature.length === expected.length &&
  crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));

let event = null;
if (valid) {
  try {
    event = JSON.parse(rawBody);
  } catch (e) {
    event = null;
  }
}

return [
  {
    json: {
      valid: valid && event !== null,
      reason: valid ? null : fresh ? 'signature mismatch' : 'missing or stale timestamp',
      event,
    },
  },
];
