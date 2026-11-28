// Workflow 2 · "Verify response & split loans"
// Convex signs its response with N8N_HMAC_SECRET. If the signature doesn't check
// out we stop (throwing triggers the error workflow) instead of emailing anyone.
const crypto = require('crypto');

const secret = $env.N8N_HMAC_SECRET;
if (!secret) throw new Error('N8N_HMAC_SECRET is not set in the n8n environment');

const res = $input.first().json;
if (res.statusCode !== 200) throw new Error(`Convex responded HTTP ${res.statusCode}`);

const headers = res.headers || {};
const timestamp = String(headers['x-lendloop-timestamp'] || '');
const signature = String(headers['x-lendloop-signature'] || '');
const rawBody = typeof res.body === 'string' ? res.body : JSON.stringify(res.body);

const now = Math.floor(Date.now() / 1000);
const expected =
  'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
const valid =
  /^\d{1,12}$/.test(timestamp) &&
  Math.abs(now - Number(timestamp)) <= 300 &&
  signature.length === expected.length &&
  crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
if (!valid) throw new Error('Response from Convex failed HMAC verification');

const data = JSON.parse(rawBody);
console.log(`[LendLoop] ${data.count} overdue loan(s) as of ${data.asOf}`);
return data.loans.map((loan) => ({ json: loan }));
