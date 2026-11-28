import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export type Availability =
  | { status: "available" }
  | { status: "on_loan"; until: string; overdue: boolean };

/**
 * A tool is "on loan" while an approved (not yet returned) loan has started.
 * Approved loans that start later are "upcoming bookings": they block those
 * dates but the tool is still shown as available today.
 */
export async function getToolLoanState(
  ctx: Pick<QueryCtx, "db">,
  toolId: Id<"tools">,
  today: string,
): Promise<{
  availability: Availability;
  current: Doc<"loans"> | null;
  upcoming: { startDate: string; endDate: string }[];
}> {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) =>
      q.eq("toolId", toolId).eq("status", "approved"),
    )
    .collect();

  const current = approved.find((l) => l.startDate <= today) ?? null;
  const upcoming = approved
    .filter((l) => l.startDate > today)
    .map(({ startDate, endDate }) => ({ startDate, endDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  const availability: Availability = current
    ? { status: "on_loan", until: current.endDate, overdue: current.endDate < today }
    : { status: "available" };

  return { availability, current, upcoming };
}
