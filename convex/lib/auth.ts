import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * Authorization helpers. RBAC is enforced HERE, inside Convex functions —
 * the UI only hides buttons as a convenience. Every public mutation calls one
 * of these before touching data.
 */

type AuthCtx = Pick<QueryCtx, "db" | "auth">;

export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID"
  | "CONFLICT";

export function appError(code: AppErrorCode, message: string): ConvexError<{
  code: AppErrorCode;
  message: string;
}> {
  return new ConvexError({ code, message });
}

/** Returns the signed-in user's record, or null (for queries that degrade gracefully). */
export async function getCurrentUser(
  ctx: AuthCtx,
): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) =>
      q.eq("tokenIdentifier", identity.tokenIdentifier),
    )
    .unique();
}

export async function requireUser(ctx: AuthCtx): Promise<Doc<"users">> {
  const user = await getCurrentUser(ctx);
  if (!user) throw appError("UNAUTHENTICATED", "Please sign in to continue.");
  return user;
}

export async function requireAdmin(ctx: AuthCtx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") {
    throw appError("FORBIDDEN", "Only admins can do that.");
  }
  return user;
}

/** Owner check for listings. Admin override must be opted into explicitly. */
export function assertToolOwner(
  user: Doc<"users">,
  tool: Doc<"tools">,
  { allowAdmin = false }: { allowAdmin?: boolean } = {},
): void {
  if (tool.ownerId === user._id) return;
  if (allowAdmin && user.role === "admin") return;
  throw appError("FORBIDDEN", "You can only manage your own listings.");
}

/** Only shares what other members need: a first name, never email or surname. */
export function publicName(user: Doc<"users"> | null): string {
  if (!user) return "A neighbor";
  return user.name.trim().split(/\s+/)[0] || "A neighbor";
}
