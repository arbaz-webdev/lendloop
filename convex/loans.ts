import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { appError, getCurrentUser, publicName, requireUser } from "./lib/auth";
import { daysBetween, isValidDay, rangesOverlap, todayUTC } from "./lib/dates";
import { enqueueLoanEvent } from "./lib/outbox";
import { LIMITS } from "./lib/validators";

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function loadLoan(ctx: Pick<QueryCtx, "db">, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw appError("NOT_FOUND", "Request not found.");
  return loan;
}

function assertLender(me: Doc<"users">, loan: Doc<"loans">) {
  if (loan.lenderId !== me._id) {
    throw appError("FORBIDDEN", "Only the tool's owner can do that.");
  }
}

function assertStatus(loan: Doc<"loans">, expected: Doc<"loans">["status"]) {
  if (loan.status !== expected) {
    throw appError("CONFLICT", `This request is already ${loan.status}.`);
  }
}

async function approvedOverlap(
  ctx: Pick<QueryCtx, "db">,
  toolId: Id<"tools">,
  range: { startDate: string; endDate: string },
  excludeLoanId?: Id<"loans">,
) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) =>
      q.eq("toolId", toolId).eq("status", "approved"),
    )
    .collect();
  return approved.find((l) => l._id !== excludeLoanId && rangesOverlap(l, range));
}

async function activityFor(ctx: Pick<QueryCtx, "db">, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return events.map((e) => ({
    _id: e._id,
    kind: e.kind,
    status: e.status,
    summary: e.summary,
    at: e.at,
  }));
}

function loanView(loan: Doc<"loans">, today: string) {
  return {
    _id: loan._id,
    toolId: loan.toolId,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    message: loan.message,
    status: loan.status,
    requestedAt: loan._creationTime,
    decidedAt: loan.decidedAt,
    returnedAt: loan.returnedAt,
    overdue: loan.status === "approved" && loan.endDate < today,
  };
}

// ─── Borrower ────────────────────────────────────────────────────────────────

export const request = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, { toolId, startDate, endDate, message }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw appError("NOT_FOUND", "That tool is no longer listed.");
    if (tool.ownerId === me._id) {
      throw appError("INVALID", "You can't borrow your own tool.");
    }

    if (!isValidDay(startDate) || !isValidDay(endDate)) {
      throw appError("INVALID", "Dates must be valid calendar days.");
    }
    const today = todayUTC();
    if (startDate < today) throw appError("INVALID", "Start date can't be in the past.");
    if (endDate < startDate) throw appError("INVALID", "End date must be on or after the start date.");
    if (daysBetween(startDate, endDate) + 1 > LIMITS.maxLoanDays) {
      throw appError("INVALID", `Loans can be at most ${LIMITS.maxLoanDays} days.`);
    }
    if (daysBetween(today, startDate) > LIMITS.maxDaysAhead) {
      throw appError("INVALID", `You can book up to ${LIMITS.maxDaysAhead} days ahead.`);
    }
    const note = message?.trim();
    if (note && note.length > LIMITS.message.max) {
      throw appError("INVALID", `Message must be at most ${LIMITS.message.max} characters.`);
    }

    const range = { startDate, endDate };
    if (await approvedOverlap(ctx, toolId, range)) {
      throw appError("CONFLICT", "The tool is already booked for some of those dates.");
    }
    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .filter((q) => q.eq(q.field("borrowerId"), me._id))
      .first();
    if (myPending) {
      throw appError("CONFLICT", "You already have a pending request for this tool.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      lenderId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      message: note || undefined,
      status: "pending",
    });
    await enqueueLoanEvent(ctx, loanId, "loan.requested");
    return loanId;
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.borrowerId !== me._id) {
      throw appError("FORBIDDEN", "You can only cancel your own requests.");
    }
    assertStatus(loan, "pending");
    await ctx.db.patch(loanId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.cancelled");
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUTC();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(
      loans.map(async (loan) => {
        const lender = await ctx.db.get(loan.lenderId);
        return {
          ...loanView(loan, today),
          lenderFirstName: publicName(lender),
          activity: await activityFor(ctx, loan._id),
        };
      }),
    );
  },
});

// ─── Lender ──────────────────────────────────────────────────────────────────

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    assertLender(me, loan);
    assertStatus(loan, "pending");
    if (!(await ctx.db.get(loan.toolId))) {
      throw appError("CONFLICT", "That listing has been removed.");
    }
    if (loan.endDate < todayUTC()) {
      throw appError("CONFLICT", "These dates have already passed — decline instead.");
    }
    if (await approvedOverlap(ctx, loan.toolId, loan, loanId)) {
      throw appError("CONFLICT", "You've already approved another loan for these dates.");
    }
    await ctx.db.patch(loanId, { status: "approved", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.approved");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    assertLender(me, loan);
    assertStatus(loan, "pending");
    await ctx.db.patch(loanId, { status: "declined", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.declined");
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    assertLender(me, loan);
    assertStatus(loan, "approved");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.returned");
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUTC();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(
      loans.map(async (loan) => {
        const borrower = await ctx.db.get(loan.borrowerId);
        return {
          ...loanView(loan, today),
          borrowerFirstName: publicName(borrower),
          activity: await activityFor(ctx, loan._id),
        };
      }),
    );
  },
});
