import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { publicName } from "./lib/auth";
import { daysBetween, isValidDay, todayUTC } from "./lib/dates";

/**
 * Internal functions behind the n8n-facing HTTP endpoints (http.ts).
 * They are `internal*`, so they can't be called from a browser — only from
 * the signature-verified HTTP actions.
 */

function reminderKey(loanId: string, day: string): string {
  return `overdue:${loanId}:${day}`;
}

/**
 * n8n workflow 2 input. Approved loans whose end date has passed, minus any
 * that already got a successful reminder today (so a re-run of the daily
 * workflow doesn't email people twice).
 */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const today = todayUTC();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) =>
        q.eq("status", "approved").lt("endDate", today),
      )
      .take(500);

    const result = [];
    for (const loan of loans) {
      const idempotencyKey = reminderKey(loan._id, today);
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", idempotencyKey))
        .first();
      if (already?.status === "sent") continue;

      const borrower = await ctx.db.get(loan.borrowerId);
      // Minimal fields for one reminder message — nothing about the lender.
      result.push({
        loanId: loan._id,
        toolName: loan.toolName,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: {
          firstName: publicName(borrower),
          email: borrower?.email ?? null,
        },
        idempotencyKey,
      });
    }
    return { asOf: today, count: result.length, loans: result };
  },
});

export const recordReminder = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    channel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (!loanId) return { result: "rejected" as const, reason: "unknown loan" };
    const loan = await ctx.db.get(loanId);
    if (!loan) return { result: "rejected" as const, reason: "unknown loan" };

    // The key must be exactly overdue:<thisLoan>:<a valid day> — n8n can't
    // write arbitrary events onto other loans by choosing its own key.
    const day = args.idempotencyKey.split(":")[2] ?? "";
    if (args.idempotencyKey !== reminderKey(loanId, day) || !isValidDay(day)) {
      return { result: "rejected" as const, reason: "idempotencyKey does not match loan" };
    }

    const event = {
      loanId,
      kind: "overdue_reminder" as const,
      status: args.status,
      summary:
        args.status === "sent" ? "Overdue reminder sent" : "Overdue reminder failed",
      channel: args.channel?.slice(0, 40),
      idempotencyKey: args.idempotencyKey,
      at: Date.now(),
    };

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .first();

    if (!existing) {
      await ctx.db.insert("automationEvents", event);
      return { result: "created" as const };
    }
    // Same key again = a retry. Only upgrade failed -> sent; everything else is a no-op.
    if (existing.status === "failed" && args.status === "sent") {
      await ctx.db.patch(existing._id, event);
      return { result: "updated" as const };
    }
    return { result: "duplicate" as const };
  },
});

export const recordWorkflowError = internalMutation({
  args: {
    workflow: v.string(),
    node: v.optional(v.string()),
    message: v.string(),
    executionId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("integrationErrors", {
      source: "n8n",
      workflow: args.workflow.slice(0, 120),
      node: args.node?.slice(0, 120),
      message: args.message.slice(0, 1000),
      executionId: args.executionId?.slice(0, 64),
      at: Date.now(),
    });
  },
});
