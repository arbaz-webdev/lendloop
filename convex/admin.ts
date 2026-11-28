import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { appError, publicName, requireAdmin } from "./lib/auth";
import { todayUTC } from "./lib/dates";
import { loanStatusValidator } from "./lib/validators";

/**
 * Admin-only functions. Every handler starts with requireAdmin(), so a
 * non-admin calling these directly (bypassing the UI) gets FORBIDDEN.
 */

export const allLoans = query({
  args: { status: v.optional(loanStatusValidator) },
  handler: async (ctx, { status }) => {
    await requireAdmin(ctx);
    const today = todayUTC();
    const loans = status
      ? await ctx.db
          .query("loans")
          .order("desc")
          .filter((q) => q.eq(q.field("status"), status))
          .take(200)
      : await ctx.db.query("loans").order("desc").take(200);
    return await Promise.all(
      loans.map(async (loan) => {
        const [lender, borrower] = await Promise.all([
          ctx.db.get(loan.lenderId),
          ctx.db.get(loan.borrowerId),
        ]);
        const lastEvent = await ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
          .order("desc")
          .first();
        return {
          _id: loan._id,
          toolName: loan.toolName,
          lender: lender?.name ?? "Deleted user",
          borrower: borrower?.name ?? "Deleted user",
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          overdue: loan.status === "approved" && loan.endDate < today,
          lastActivity: lastEvent
            ? { summary: lastEvent.summary, status: lastEvent.status, at: lastEvent.at }
            : null,
        };
      }),
    );
  },
});

export const users = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(500);
    return await Promise.all(
      users.map(async (u) => {
        const tools = await ctx.db
          .query("tools")
          .withIndex("by_owner", (q) => q.eq("ownerId", u._id))
          .collect();
        return {
          _id: u._id,
          name: u.name,
          email: u.email,
          role: u.role,
          trustedLender: u.trustedLender,
          listingCount: tools.length,
        };
      }),
    );
  },
});

export const allListings = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const tools = await ctx.db.query("tools").order("desc").take(300);
    return await Promise.all(
      tools.map(async (t) => ({
        _id: t._id,
        name: t.name,
        category: t.category,
        owner: publicName(await ctx.db.get(t.ownerId)),
        createdAt: t._creationTime,
      })),
    );
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    const admin = await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw appError("NOT_FOUND", "User not found.");
    await ctx.db.patch(userId, { trustedLender: trusted });
    await ctx.db.insert("auditLog", {
      actorId: admin._id,
      action: trusted ? "user.trusted_lender_granted" : "user.trusted_lender_revoked",
      target: `users/${userId}`,
      at: Date.now(),
    });
  },
});

/** Outbox + n8n error reports, so integration failures are never silent. */
export const integrationHealth = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [failed, recent, errors, audit] = await Promise.all([
      ctx.db
        .query("webhookDeliveries")
        .withIndex("by_status", (q) => q.eq("status", "failed"))
        .order("desc")
        .take(50),
      ctx.db.query("webhookDeliveries").order("desc").take(20),
      ctx.db.query("integrationErrors").order("desc").take(50),
      ctx.db.query("auditLog").order("desc").take(20),
    ]);
    const counts = { pending: 0, delivered: 0, failed: 0, skipped: 0 };
    for (const d of recent) counts[d.status]++;
    return {
      failedDeliveries: failed.map((d) => ({
        _id: d._id,
        type: d.type,
        attempts: d.attempts,
        lastError: d.lastError,
        at: d._creationTime,
      })),
      recentDeliveries: recent.map((d) => ({
        _id: d._id,
        type: d.type,
        status: d.status,
        attempts: d.attempts,
        lastError: d.lastError,
        at: d._creationTime,
      })),
      recentCounts: counts,
      errors: errors.map((e) => ({
        _id: e._id,
        source: e.source,
        workflow: e.workflow,
        node: e.node,
        message: e.message,
        executionId: e.executionId,
        at: e.at,
      })),
      audit: await Promise.all(
        audit.map(async (a) => ({
          _id: a._id,
          actor: (await ctx.db.get(a.actorId))?.name ?? "Unknown",
          action: a.action,
          target: a.target,
          detail: a.detail,
          at: a.at,
        })),
      ),
    };
  },
});

/** Manually re-queue a delivery that exhausted its automatic retries. */
export const retryDelivery = mutation({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    await requireAdmin(ctx);
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery) throw appError("NOT_FOUND", "Delivery not found.");
    if (delivery.status === "delivered") {
      throw appError("CONFLICT", "Already delivered.");
    }
    await ctx.db.patch(deliveryId, { status: "pending", attempts: 0 });
    await ctx.scheduler.runAfter(0, internal.notifications.deliver, { deliveryId });
  },
});
