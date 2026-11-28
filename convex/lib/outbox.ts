import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LoanEventType } from "./validators";

/**
 * Transactional outbox: the delivery row is written in the SAME mutation as
 * the status change, and the HTTP call is scheduled to run after it commits.
 * If the mutation rolls back, no webhook is sent; if n8n is down, the action
 * retries (see notifications.ts) instead of losing the event.
 */
export async function enqueueLoanEvent(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  type: LoanEventType,
): Promise<Id<"webhookDeliveries">> {
  const deliveryId = await ctx.db.insert("webhookDeliveries", {
    loanId,
    type,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, {
    deliveryId,
  });
  return deliveryId;
}
