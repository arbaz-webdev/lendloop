// Error workflow · "Format & sign error report"
// Runs whenever a LendLoop workflow fails (after its own node retries are used up).
// Logs loudly and prepares a signed report for Convex, so the failure shows up in
// the app's Admin → Integration health panel instead of disappearing.
const crypto = require('crypto');

const execution = $json.execution || {};
const workflow = $json.workflow || {};
const trigger = $json.trigger || {};
const err = execution.error || trigger.error || {};

const report = {
  workflow: String(workflow.name || 'unknown workflow').slice(0, 120),
  node: String((err.node && err.node.name) || execution.lastNodeExecuted || '').slice(0, 120) || undefined,
  message: String(err.message || 'Unknown error').slice(0, 1000),
  executionId: execution.id ? String(execution.id) : undefined,
};

console.error(`[LendLoop workflow failure] ${report.workflow} / ${report.node}: ${report.message}`);

const secret = $env.CONVEX_HMAC_SECRET;
if (!secret) throw new Error('CONVEX_HMAC_SECRET is not set — cannot report the failure to Convex');

const rawBody = JSON.stringify(report);
const timestamp = String(Math.floor(Date.now() / 1000));
const signature =
  'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

return [{ json: { ...report, rawBody, timestamp, signature } }];
