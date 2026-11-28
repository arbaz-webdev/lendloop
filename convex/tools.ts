import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import {
  appError,
  assertToolOwner,
  getCurrentUser,
  publicName,
  requireUser,
} from "./lib/auth";
import { getToolLoanState } from "./lib/availability";
import { todayUTC } from "./lib/dates";
import { enqueueLoanEvent } from "./lib/outbox";
import {
  categoryValidator,
  conditionValidator,
  LIMITS,
} from "./lib/validators";

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};

function cleanToolInput(input: { name: string; description: string }) {
  const name = input.name.trim().replace(/\s+/g, " ");
  const description = input.description.trim();
  if (name.length < LIMITS.toolName.min || name.length > LIMITS.toolName.max) {
    throw appError(
      "INVALID",
      `Name must be ${LIMITS.toolName.min}–${LIMITS.toolName.max} characters.`,
    );
  }
  if (description.length > LIMITS.description.max) {
    throw appError(
      "INVALID",
      `Description must be at most ${LIMITS.description.max} characters.`,
    );
  }
  return { name, description };
}

// ─── Public (signed-out) ─────────────────────────────────────────────────────

/**
 * Landing page list. Deliberately returns ONLY name + category of tools that
 * are available today — no owner, condition, description or loan data.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUTC();
    const tools = await ctx.db.query("tools").order("desc").take(100);
    const result: { _id: Doc<"tools">["_id"]; name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      const { availability } = await getToolLoanState(ctx, tool._id, today);
      if (availability.status === "available") {
        result.push({ _id: tool._id, name: tool.name, category: tool.category });
      }
    }
    return result;
  },
});

// ─── Signed-in ───────────────────────────────────────────────────────────────

export const browse = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUTC();

    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .order("desc")
          .take(200)
      : await ctx.db.query("tools").order("desc").take(200);

    return await Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get(tool.ownerId);
        const { availability, upcoming } = await getToolLoanState(ctx, tool._id, today);
        const myPending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) =>
            q.eq("toolId", tool._id).eq("status", "pending"),
          )
          .filter((q) => q.eq(q.field("borrowerId"), me._id))
          .first();
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          isMine: tool.ownerId === me._id,
          // Other members see a first name + trust badge, nothing else.
          owner: {
            firstName: publicName(owner),
            trustedLender: owner?.trustedLender ?? false,
          },
          availability,
          upcoming,
          hasPendingRequest: myPending !== null,
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUTC();
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(
      tools.map(async (tool) => {
        const { availability, upcoming } = await getToolLoanState(ctx, tool._id, today);
        const pending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) =>
            q.eq("toolId", tool._id).eq("status", "pending"),
          )
          .collect();
        return { ...tool, availability, upcoming, pendingCount: pending.length };
      }),
    );
  },
});

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const { name, description } = cleanToolInput(args);
    const owned = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .take(LIMITS.maxToolsPerUser);
    if (owned.length >= LIMITS.maxToolsPerUser) {
      throw appError("CONFLICT", `You can list up to ${LIMITS.maxToolsPerUser} tools.`);
    }
    return await ctx.db.insert("tools", {
      ownerId: me._id, // always the caller — never taken from the client
      name,
      description,
      category: args.category,
      condition: args.condition,
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw appError("NOT_FOUND", "Listing not found.");
    assertToolOwner(me, tool); // admins remove listings, they don't edit them
    const { name, description } = cleanToolInput(args);
    await ctx.db.patch(toolId, {
      name,
      description,
      category: args.category,
      condition: args.condition,
    });
  },
});

/**
 * Owners can delete their own listing (if it's not currently lent out);
 * admins can remove any listing. Pending requests are cancelled and the
 * borrowers notified.
 */
export const remove = mutation({
  args: { toolId: v.id("tools"), reason: v.optional(v.string()) },
  handler: async (ctx, { toolId, reason }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw appError("NOT_FOUND", "Listing not found.");
    assertToolOwner(me, tool, { allowAdmin: true });

    const isOwner = tool.ownerId === me._id;
    const { current } = await getToolLoanState(ctx, toolId, todayUTC());
    if (isOwner && current) {
      throw appError(
        "CONFLICT",
        "This tool is currently lent out. Mark it returned before deleting.",
      );
    }

    await cancelOpenRequests(ctx, tool);
    await ctx.db.delete(toolId);

    if (!isOwner) {
      await ctx.db.insert("auditLog", {
        actorId: me._id,
        action: "tool.removed_by_admin",
        target: `tools/${toolId}`,
        detail: `"${tool.name}"${reason ? ` — ${reason.slice(0, 200)}` : ""}`,
        at: Date.now(),
      });
    }
  },
});

async function cancelOpenRequests(ctx: MutationCtx, tool: Doc<"tools">) {
  const pending = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) =>
      q.eq("toolId", tool._id).eq("status", "pending"),
    )
    .collect();
  for (const loan of pending) {
    await ctx.db.patch(loan._id, { status: "cancelled", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loan._id, "loan.listing_removed");
  }
}
