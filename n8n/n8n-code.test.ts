// @vitest-environment node
/**
 * Runs the n8n Code-node scripts (n8n/code/*.js) in a tiny fake n8n context and
 * checks they interoperate with Convex's signing code (convex/lib/hmac.ts):
 * Web Crypto on the Convex side, Node `crypto` on the n8n side.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { sign, verify } from "../convex/lib/hmac";

const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

type Item = { json: Record<string, unknown>; binary?: Record<string, unknown> };

async function runNode(file: string, ctx: { env: Record<string, string>; items?: Item[]; json?: unknown; staticData?: Record<string, unknown> }) {
  const src = readFileSync(join(__dirname, "code", `${file}.js`), "utf8");
  const items = ctx.items ?? [];
  const fn = new AsyncFunction("require", "$env", "$input", "$json", "$getWorkflowStaticData", "console", src);
  const quiet = { log() {}, error() {} };
  return fn.call(
    { helpers: { getBinaryDataBuffer: async () => { throw new Error("no binary"); } } },
    require,
    ctx.env,
    { first: () => items[0], all: () => items },
    ctx.json,
    () => (ctx.staticData ??= {}),
    quiet,
  );
}

const env = {
  N8N_HMAC_SECRET: "n8n-side-secret",
  CONVEX_HMAC_SECRET: "convex-side-secret",
  CONVEX_SITE_URL: "https://example.convex.site",
};

describe("workflow 1: verify inbound Convex webhook", () => {
  const event = {
    eventId: "evt1",
    type: "loan.requested",
    loan: { id: "l1", toolName: "Drill", startDate: "2026-12-01", endDate: "2026-12-02", status: "pending" },
    recipient: { role: "lender", firstName: "Lena", email: "lena@example.com" },
  };

  test("accepts a payload signed by Convex", async () => {
    const raw = JSON.stringify(event);
    const { timestamp, signature } = await sign(env.N8N_HMAC_SECRET, raw);
    const [out] = await runNode("verify-inbound", {
      env,
      items: [{ json: { headers: { "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature }, body: event } }],
    });
    expect(out.json.valid).toBe(true);
    expect(out.json.event).toEqual(event);
  });

  test("rejects tampered body and wrong secret", async () => {
    const raw = JSON.stringify(event);
    const { timestamp, signature } = await sign("some-other-secret", raw);
    const [bad] = await runNode("verify-inbound", {
      env,
      items: [{ json: { headers: { "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature }, body: event } }],
    });
    expect(bad.json.valid).toBe(false);

    const good = await sign(env.N8N_HMAC_SECRET, raw);
    const [tampered] = await runNode("verify-inbound", {
      env,
      items: [{ json: { headers: { "x-lendloop-timestamp": good.timestamp, "x-lendloop-signature": good.signature }, body: { ...event, type: "loan.approved" } } }],
    });
    expect(tampered.json.valid).toBe(false);
  });

  test("duplicate eventIds are not sent twice", async () => {
    const staticData = {};
    const msg = await runNode("compose-message", { env, json: { event } });
    const first = await runNode("send-notification", { env, json: msg.json, staticData });
    const second = await runNode("send-notification", { env, json: msg.json, staticData });
    expect(first.json.status).toBe("sent");
    expect(second.json.status).toBe("duplicate");
  });
});

describe("workflow 2: n8n -> Convex signing", () => {
  test("fetch request signature verifies with Convex's verifier", async () => {
    const [out] = await runNode("sign-fetch", { env });
    const result = await verify({
      secret: env.CONVEX_HMAC_SECRET,
      rawBody: out.json.rawBody,
      timestamp: out.json.timestamp,
      signature: out.json.signature,
    });
    expect(result.ok).toBe(true);
  });

  test("verifies Convex's signed response and splits loans", async () => {
    const body = JSON.stringify({ asOf: "2026-12-05", count: 1, loans: [{ loanId: "l1", idempotencyKey: "overdue:l1:2026-12-05" }] });
    const { timestamp, signature } = await sign(env.N8N_HMAC_SECRET, body);
    const items = await runNode("verify-and-split", {
      env,
      items: [{ json: { statusCode: 200, body, headers: { "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature } } }],
    });
    expect(items).toEqual([{ json: { loanId: "l1", idempotencyKey: "overdue:l1:2026-12-05" } }]);

    await expect(
      runNode("verify-and-split", {
        env,
        items: [{ json: { statusCode: 200, body: body.replace("l1", "l2"), headers: { "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature } } }],
      }),
    ).rejects.toThrow(/HMAC/);
  });

  test("write-back and error report are signed for Convex", async () => {
    const wb = await runNode("sign-writeback", {
      env,
      json: { idempotencyKey: "overdue:l1:2026-12-05", loanId: "l1", status: "sent", channel: "email-mock" },
    });
    expect((await verify({ secret: env.CONVEX_HMAC_SECRET, ...wb.json })).ok).toBe(true);

    const [report] = await runNode("format-error", {
      env,
      json: { workflow: { name: "LendLoop – Daily overdue reminders" }, execution: { id: "9", error: { message: "boom", node: { name: "Fetch" } } } },
    });
    expect(report.json).toMatchObject({ node: "Fetch", message: "boom", executionId: "9" });
    expect((await verify({ secret: env.CONVEX_HMAC_SECRET, ...report.json })).ok).toBe(true);
  });
});
