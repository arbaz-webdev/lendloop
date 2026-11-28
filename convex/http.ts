import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign, verify } from "./lib/hmac";

/**
 * n8n -> Convex endpoints, served at https://<deployment>.convex.site/n8n/*
 *
 * Every request must be HMAC-signed with CONVEX_HMAC_SECRET (see lib/hmac.ts).
 * Responses carrying data are signed with N8N_HMAC_SECRET so n8n can verify
 * they really came from Convex. Two secrets = one per direction: leaking the
 * n8n side's verify key doesn't let anyone forge writes into Convex.
 */

const MAX_BODY_BYTES = 16 * 1024;

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

async function signedJson(data: unknown, status = 200): Promise<Response> {
  const body = JSON.stringify(data);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const secret = process.env.N8N_HMAC_SECRET;
  if (secret) {
    const { timestamp, signature } = await sign(secret, body);
    headers[TIMESTAMP_HEADER] = timestamp;
    headers[SIGNATURE_HEADER] = signature;
  }
  return new Response(body, { status, headers });
}

type Verified =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: Response };

async function readSignedJson(request: Request): Promise<Verified> {
  const secret = process.env.CONVEX_HMAC_SECRET;
  if (!secret) {
    console.error("CONVEX_HMAC_SECRET is not set; rejecting n8n call");
    return { ok: false, response: json({ error: "Integration not configured" }, 503) };
  }
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > MAX_BODY_BYTES) {
    return { ok: false, response: json({ error: "Payload too large" }, 413) };
  }
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return { ok: false, response: json({ error: "Payload too large" }, 413) };
  }

  const result = await verify({
    secret,
    rawBody,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
  });
  if (!result.ok) {
    // Log the reason server-side, but don't tell the caller which check failed.
    console.warn(`Rejected unsigned/invalid n8n request: ${result.reason}`);
    return { ok: false, response: json({ error: "Invalid signature" }, 401) };
  }

  try {
    const body: unknown = JSON.parse(rawBody || "{}");
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, response: json({ error: "Body must be a JSON object" }, 400) };
  }
}

const str = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;

const http = httpRouter();

/** Workflow 2, step 1: fetch overdue loans (signed request, signed response). */
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const verified = await readSignedJson(request);
    if (!verified.ok) return verified.response;
    const data = await ctx.runQuery(internal.integrations.overdueLoans, {});
    return await signedJson(data);
  }),
});

/** Workflow 2, step 3: write reminder status back (idempotent per loan/day). */
http.route({
  path: "/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const verified = await readSignedJson(request);
    if (!verified.ok) return verified.response;
    const { body } = verified;

    const idempotencyKey = str(body.idempotencyKey, 120);
    const loanId = str(body.loanId, 64);
    const status = body.status === "sent" || body.status === "failed" ? body.status : undefined;
    if (!idempotencyKey || !loanId || !status) {
      return json({ error: "idempotencyKey, loanId and status (sent|failed) are required" }, 400);
    }

    const outcome = await ctx.runMutation(internal.integrations.recordReminder, {
      idempotencyKey,
      loanId,
      status,
      channel: str(body.channel, 40),
    });
    if (outcome.result === "rejected") return json(outcome, 422);
    return await signedJson(outcome);
  }),
});

/** Called by the n8n error workflow so failures show up in the admin panel. */
http.route({
  path: "/n8n/workflow-error",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const verified = await readSignedJson(request);
    if (!verified.ok) return verified.response;
    const { body } = verified;
    const workflow = str(body.workflow, 120);
    const message = str(body.message, 1000);
    if (!workflow || !message) {
      return json({ error: "workflow and message are required" }, 400);
    }
    await ctx.runMutation(internal.integrations.recordWorkflowError, {
      workflow,
      message,
      node: str(body.node, 120),
      executionId: str(body.executionId, 64),
    });
    return json({ ok: true });
  }),
});

export default http;
