import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { publicName } from "./lib/auth";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign } from "./lib/hmac";
import type { LoanEventType } from "./lib/validators";

/**
 * n8n workflow 1 — "request notification".
 *
 * Convex POSTs a signed, minimal event to N8N_WEBHOOK_URL whenever a borrow
 * request is created or changes status. Failed calls are retried with
 * backoff; the final failure lands in integrationErrors and the admin panel.
 */

const MAX_ATTEMPTS = 5;
/** Delay before attempt n+1 (index = attempts made so far - 1). */
const RETRY_DELAYS_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000];
const REQUEST_TIMEOUT_MS = 10_000;

/** Who is told about each event — and therefore whose contact details are sent. */
const EVENT_RECIPIENT: Record<LoanEventType, "lender" | "borrower"> = {
  "loan.requested": "lender",
  "loan.cancelled": "lender",
  "loan.approved": "borrower",
  "loan.declined": "borrower",
  "loan.listing_removed": "borrower",
  "loan.returned": "borrower",
};

const EVENT_SUMMARY: Record<LoanEventType, string> = {
  "loan.requested": "Lender notified of new request",
  "loan.cancelled": "Lender notified: request cancelled",
  "loan.approved": "Borrower notified: request approved",
  "loan.declined": "Borrower notified: request declined",
  "loan.listing_removed": "Borrower notified: listing removed",
  "loan.returned": "Borrower notified: return confirmed",
};

/**
 * Data minimisation: n8n gets exactly what it needs to write one message —
 * the recipient's first name + email, the tool name and the dates. No user
 * IDs, surnames, the other party's contact details, descriptions or notes.
 */
export const buildPayload = internalQuery({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.status !== "pending") return null;
    const loan = await ctx.db.get(delivery.loanId);
    if (!loan) return null;
    const recipientRole = EVENT_RECIPIENT[delivery.type];
    const recipient: Doc<"users"> | null = await ctx.db.get(
      recipientRole === "lender" ? loan.lenderId : loan.borrowerId,
    );
    return {
      eventId: delivery._id,
      type: delivery.type,
      occurredAt: new Date(delivery._creationTime).toISOString(),
      loan: {
        id: loan._id,
        toolName: loan.toolName,
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
      },
      recipient: {
        role: recipientRole,
        firstName: publicName(recipient),
        email: recipient?.email ?? null,
      },
    };
  },
});

export const deliver = internalAction({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const payload = await ctx.runQuery(internal.notifications.buildPayload, { deliveryId });
    if (!payload) return; // already delivered, or loan deleted

    const url = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.N8N_HMAC_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.notifications.recordOutcome, {
        deliveryId,
        outcome: "skipped",
        error: "N8N_WEBHOOK_URL / N8N_HMAC_SECRET not configured",
      });
      return;
    }

    const body = JSON.stringify(payload);
    const { timestamp, signature } = await sign(secret, body);
    let error: string | undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
          "X-LendLoop-Event-Id": payload.eventId,
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) error = `n8n responded HTTP ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    } finally {
      clearTimeout(timer);
    }

    await ctx.runMutation(internal.notifications.recordOutcome, {
      deliveryId,
      outcome: error ? "error" : "delivered",
      error,
    });
  },
});

export const recordOutcome = internalMutation({
  args: {
    deliveryId: v.id("webhookDeliveries"),
    outcome: v.union(v.literal("delivered"), v.literal("error"), v.literal("skipped")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { deliveryId, outcome, error }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.status !== "pending") return;
    const attempts = delivery.attempts + 1;
    const now = Date.now();

    if (outcome === "delivered") {
      await ctx.db.patch(deliveryId, {
        status: "delivered",
        attempts,
        deliveredAt: now,
        lastError: undefined,
      });
      const event = {
        loanId: delivery.loanId,
        kind: "request_notification" as const,
        status: "sent" as const,
        summary: EVENT_SUMMARY[delivery.type],
        channel: "n8n",
        idempotencyKey: `notify:${deliveryId}`,
        at: now,
      };
      // A manual retry may succeed after an earlier "failed" event was logged.
      const previous = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", event.idempotencyKey))
        .first();
      if (previous) await ctx.db.patch(previous._id, event);
      else await ctx.db.insert("automationEvents", event);
      return;
    }

    if (outcome === "skipped") {
      await ctx.db.patch(deliveryId, { status: "skipped", attempts, lastError: error });
      return;
    }

    if (attempts < MAX_ATTEMPTS) {
      await ctx.db.patch(deliveryId, { attempts, lastError: error });
      await ctx.scheduler.runAfter(
        RETRY_DELAYS_MS[attempts - 1] ?? RETRY_DELAYS_MS.at(-1)!,
        internal.notifications.deliver,
        { deliveryId },
      );
      return;
    }

    // Out of retries: make it loud.
    await ctx.db.patch(deliveryId, { status: "failed", attempts, lastError: error });
    await ctx.db.insert("integrationErrors", {
      source: "convex",
      workflow: "request-notification (outbound webhook)",
      message: `Delivery of ${delivery.type} failed after ${attempts} attempts: ${error ?? "unknown error"}`,
      at: now,
    });
    await ctx.db.insert("automationEvents", {
      loanId: delivery.loanId,
      kind: "request_notification",
      status: "failed",
      summary: `Notification failed (${delivery.type.replace("loan.", "")})`,
      channel: "n8n",
      idempotencyKey: `notify:${deliveryId}`,
      at: now,
    });
  },
});
