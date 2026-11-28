import { v, type Infer } from "convex/values";

/**
 * Shared validators. Every public function validates its arguments with these,
 * so malformed input is rejected by Convex before any handler code runs.
 */

export const CATEGORIES = [
  "power_tools",
  "hand_tools",
  "garden",
  "ladders",
  "cleaning",
  "camping",
  "kitchen",
  "other",
] as const;

export const CONDITIONS = ["new", "good", "fair", "worn"] as const;

export const categoryValidator = v.union(
  ...CATEGORIES.map((c) => v.literal(c)),
);
export const conditionValidator = v.union(
  ...CONDITIONS.map((c) => v.literal(c)),
);

export const roleValidator = v.union(v.literal("admin"), v.literal("user"));

/**
 * Loan lifecycle:
 *   pending ─┬─> approved ──> returned
 *            ├─> declined
 *            └─> cancelled  (by borrower, or because the listing was removed)
 */
export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

/** Events Convex sends to n8n (workflow 1). */
export const loanEventTypeValidator = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.cancelled"),
  v.literal("loan.listing_removed"),
  v.literal("loan.returned"),
);

export type Category = Infer<typeof categoryValidator>;
export type Condition = Infer<typeof conditionValidator>;
export type LoanStatus = Infer<typeof loanStatusValidator>;
export type LoanEventType = Infer<typeof loanEventTypeValidator>;

export const LIMITS = {
  toolName: { min: 2, max: 80 },
  description: { max: 500 },
  message: { max: 300 },
  maxLoanDays: 30,
  maxDaysAhead: 90,
  maxToolsPerUser: 50,
} as const;
