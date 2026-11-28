import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  categoryValidator,
  conditionValidator,
  loanEventTypeValidator,
  loanStatusValidator,
  roleValidator,
} from "./lib/validators";

export default defineSchema({
  /** One row per Clerk user, created on first sign-in (users.store). */
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: roleValidator,
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  /** A borrow request; once approved it is the loan itself. */
  loans: defineTable({
    toolId: v.id("tools"),
    /** Snapshot so history survives the listing being removed. */
    toolName: v.string(),
    lenderId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    message: v.optional(v.string()),
    status: loanStatusValidator,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_status_endDate", ["status", "endDate"]),

  /**
   * Per-loan automation activity ("Reminder sent 2 days ago").
   * `idempotencyKey` is unique: n8n retries of the same write-back are no-ops.
   */
  automationEvents: defineTable({
    loanId: v.id("loans"),
    kind: v.union(
      v.literal("request_notification"),
      v.literal("overdue_reminder"),
    ),
    status: v.union(v.literal("sent"), v.literal("failed")),
    summary: v.string(),
    channel: v.optional(v.string()),
    idempotencyKey: v.string(),
    at: v.number(),
  })
    .index("by_loan", ["loanId", "at"])
    .index("by_idempotency", ["idempotencyKey"]),

  /**
   * Outbox for Convex -> n8n webhooks. Retried with backoff; a final failure
   * is surfaced in the admin "Integration health" panel, never dropped.
   * The payload is rebuilt at send time, so no PII is stored here.
   * The row's _id doubles as the eventId n8n can use to de-duplicate.
   */
  webhookDeliveries: defineTable({
    loanId: v.id("loans"),
    type: loanEventTypeValidator,
    status: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
      v.literal("skipped"),
    ),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
  })
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  /** Failures reported by n8n's error workflow or by the Convex outbox. */
  integrationErrors: defineTable({
    source: v.union(v.literal("n8n"), v.literal("convex")),
    workflow: v.string(),
    node: v.optional(v.string()),
    message: v.string(),
    executionId: v.optional(v.string()),
    at: v.number(),
  }),

  /** Admin actions are recorded for accountability. */
  auditLog: defineTable({
    actorId: v.id("users"),
    action: v.string(),
    target: v.string(),
    detail: v.optional(v.string()),
    at: v.number(),
  }),
});
