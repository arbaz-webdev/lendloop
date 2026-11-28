import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign, verify } from "./lib/hmac";
import { day, setup, signIn, type T } from "./test.setup";

const CONVEX_SECRET = "test-convex-secret";
const N8N_SECRET = "test-n8n-secret";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubEnv("CONVEX_HMAC_SECRET", CONVEX_SECRET);
  vi.stubEnv("N8N_HMAC_SECRET", N8N_SECRET);
  vi.stubEnv("ADMIN_EMAILS", "admin@example.com");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function signedPost(t: T, path: string, data: unknown, secret = CONVEX_SECRET) {
  const body = JSON.stringify(data);
  const { timestamp, signature } = await sign(secret, body);
  return t.fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [TIMESTAMP_HEADER]: timestamp,
      [SIGNATURE_HEADER]: signature,
    },
    body,
  });
}

/** A borrower with an approved loan that ended 3 days ago. */
async function overdueWorld() {
  const t = setup();
  const lender = await signIn(t, "Lena Lender", "lena@example.com");
  const borrower = await signIn(t, "Bo Borrower", "bo@example.com");
  const toolId = await lender.as.mutation(api.tools.create, {
    name: "Ladder",
    category: "ladders",
    condition: "good",
    description: "",
  });
  const loanId: Id<"loans"> = await t.run((ctx) =>
    ctx.db.insert("loans", {
      toolId,
      toolName: "Ladder",
      lenderId: lender.userId,
      borrowerId: borrower.userId,
      startDate: day(-7),
      endDate: day(-3),
      status: "approved",
    }),
  );
  return { t, lender, borrower, loanId };
}

describe("hmac", () => {
  test("round-trips and rejects tampering / stale timestamps", async () => {
    const { timestamp, signature } = await sign("s", '{"a":1}', 1_000);
    expect(await verify({ secret: "s", rawBody: '{"a":1}', timestamp, signature, nowSeconds: 1_010 })).toEqual({ ok: true });
    expect((await verify({ secret: "s", rawBody: '{"a":2}', timestamp, signature, nowSeconds: 1_010 })).ok).toBe(false);
    expect((await verify({ secret: "x", rawBody: '{"a":1}', timestamp, signature, nowSeconds: 1_010 })).ok).toBe(false);
    expect(await verify({ secret: "s", rawBody: '{"a":1}', timestamp, signature, nowSeconds: 2_000 })).toEqual({ ok: false, reason: "stale" });
  });
});

describe("n8n -> Convex endpoints", () => {
  test("reject unsigned and wrongly-signed requests", async () => {
    const { t } = await overdueWorld();
    const unsigned = await t.fetch("/n8n/overdue-loans", { method: "POST", body: "{}" });
    expect(unsigned.status).toBe(401);
    const wrongKey = await signedPost(t, "/n8n/overdue-loans", {}, "not-the-secret");
    expect(wrongKey.status).toBe(401);
  });

  test("overdue-loans returns minimal fields and a signed response", async () => {
    const { t, loanId } = await overdueWorld();
    const res = await signedPost(t, "/n8n/overdue-loans", {});
    expect(res.status).toBe(200);
    const raw = await res.text();
    const check = await verify({
      secret: N8N_SECRET,
      rawBody: raw,
      timestamp: res.headers.get(TIMESTAMP_HEADER),
      signature: res.headers.get(SIGNATURE_HEADER),
    });
    expect(check.ok).toBe(true);

    const data = JSON.parse(raw);
    expect(data.count).toBe(1);
    expect(data.loans[0]).toEqual({
      loanId,
      toolName: "Ladder",
      endDate: day(-3),
      daysOverdue: 3,
      borrower: { firstName: "Bo", email: "bo@example.com" },
      idempotencyKey: `overdue:${loanId}:${day(0)}`,
    });
  });

  test("reminder write-back is idempotent per loan per day", async () => {
    const { t, borrower, loanId } = await overdueWorld();
    const payload = {
      idempotencyKey: `overdue:${loanId}:${day(0)}`,
      loanId,
      status: "sent",
      channel: "email-mock",
    };
    const first = await signedPost(t, "/n8n/reminder-status", payload);
    expect(await first.json()).toEqual({ result: "created" });
    const retry = await signedPost(t, "/n8n/reminder-status", payload);
    expect(await retry.json()).toEqual({ result: "duplicate" });

    const [loan] = (await borrower.as.query(api.loans.mine, {}))!;
    expect(loan.activity.filter((a) => a.kind === "overdue_reminder")).toHaveLength(1);

    // Already reminded today -> not returned again by the daily fetch.
    const again = await (await signedPost(t, "/n8n/overdue-loans", {})).json();
    expect(again.count).toBe(0);
  });

  test("write-back can't target a loan with someone else's key", async () => {
    const { t, loanId } = await overdueWorld();
    const res = await signedPost(t, "/n8n/reminder-status", {
      idempotencyKey: `overdue:somethingelse:${day(0)}`,
      loanId,
      status: "sent",
    });
    expect(res.status).toBe(422);
  });

  test("workflow-error reports show up for admins", async () => {
    const { t } = await overdueWorld();
    const admin = await signIn(t, "Ada Admin", "admin@example.com");
    const res = await signedPost(t, "/n8n/workflow-error", {
      workflow: "LendLoop – Overdue reminders",
      node: "Fetch overdue loans",
      message: "ECONNREFUSED",
      executionId: "42",
    });
    expect(res.status).toBe(200);
    const health = await admin.as.query(api.admin.integrationHealth, {});
    expect(health.errors[0]).toMatchObject({ source: "n8n", message: "ECONNREFUSED" });
  });
});

describe("Convex -> n8n request notifications", () => {
  async function requestWorld() {
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-loan-events");
    const t = setup();
    const lender = await signIn(t, "Lena Lender", "lena@example.com");
    const borrower = await signIn(t, "Bo Borrower", "bo@example.com");
    const toolId = await lender.as.mutation(api.tools.create, {
      name: "Tent",
      category: "camping",
      condition: "good",
      description: "Private notes the lender wrote",
    });
    return { t, lender, borrower, toolId };
  }

  test("sends a signed, minimal payload and logs activity", async () => {
    const calls: { body: string; headers: Headers }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({ body: String(init.body), headers: new Headers(init.headers) });
        return new Response("ok", { status: 200 });
      }),
    );
    const { t, borrower, toolId } = await requestWorld();
    await borrower.as.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(2),
      message: "Can I pick it up at 6?",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(1);
    const { body, headers } = calls[0];
    const ok = await verify({
      secret: N8N_SECRET,
      rawBody: body,
      timestamp: headers.get(TIMESTAMP_HEADER),
      signature: headers.get(SIGNATURE_HEADER),
    });
    expect(ok.ok).toBe(true);

    const payload = JSON.parse(body);
    expect(payload.type).toBe("loan.requested");
    expect(payload.recipient).toEqual({ role: "lender", firstName: "Lena", email: "lena@example.com" });
    // Nothing beyond what the message needs: no borrower identity, notes or descriptions.
    expect(body).not.toContain("bo@example.com");
    expect(body).not.toContain("Borrower");
    expect(body).not.toContain("pick it up");
    expect(body).not.toContain("Private notes");

    const [loan] = (await borrower.as.query(api.loans.mine, {}))!;
    expect(loan.activity[0]).toMatchObject({ status: "sent", summary: "Lender notified of new request" });
  });

  test("retries with backoff, then fails loudly", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { t, borrower, toolId } = await requestWorld();
    const admin = await signIn(t, "Ada Admin", "admin@example.com");
    await borrower.as.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const health = await admin.as.query(api.admin.integrationHealth, {});
    expect(health.failedDeliveries).toHaveLength(1);
    expect(health.failedDeliveries[0].lastError).toContain("503");
    expect(health.errors[0].source).toBe("convex");
    const [loan] = (await borrower.as.query(api.loans.mine, {}))!;
    expect(loan.activity[0].status).toBe("failed");
  });
});
