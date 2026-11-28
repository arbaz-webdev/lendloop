// Workflow 2 · "Sign fetch request"
// n8n -> Convex calls are signed with CONVEX_HMAC_SECRET (a different secret from
// the Convex -> n8n direction).
const crypto = require('crypto');

const secret = $env.CONVEX_HMAC_SECRET;
if (!secret) throw new Error('CONVEX_HMAC_SECRET is not set in the n8n environment');
if (!$env.CONVEX_SITE_URL) throw new Error('CONVEX_SITE_URL is not set in the n8n environment');

const rawBody = JSON.stringify({ requestedAt: new Date().toISOString() });
const timestamp = String(Math.floor(Date.now() / 1000));
const signature =
  'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

return [{ json: { rawBody, timestamp, signature } }];
