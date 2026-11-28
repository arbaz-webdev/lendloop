import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { appError, getCurrentUser } from "./lib/auth";
import { roleValidator } from "./lib/validators";

function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Called by the client after sign-in. Creates/refreshes the user row from the
 * verified Clerk JWT; the client cannot choose its own role.
 *
 * Admin bootstrap: emails listed in the ADMIN_EMAILS Convex env var are
 * promoted on sign-in (verified emails only). Alternatively run
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw appError("UNAUTHENTICATED", "Please sign in to continue.");

    const name =
      identity.name ||
      [identity.givenName, identity.familyName].filter(Boolean).join(" ") ||
      identity.nickname ||
      "Neighbor";
    const email = identity.email?.toLowerCase();
    const shouldBeAdmin =
      !!email && identity.emailVerified !== false && adminEmails().includes(email);

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", identity.tokenIdentifier),
      )
      .unique();

    if (existing) {
      const patch: Partial<typeof existing> = {};
      if (existing.name !== name) patch.name = name;
      if (existing.email !== email) patch.email = email;
      if (shouldBeAdmin && existing.role !== "admin") patch.role = "admin";
      if (Object.keys(patch).length) await ctx.db.patch(existing._id, patch);
      return existing._id;
    }

    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: shouldBeAdmin ? "admin" : "user",
      trustedLender: false,
    });
  },
});

/** The current user's own profile (never another user's). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/** CLI/dashboard only (internal): `npx convex run users:setRole '{...}'`. */
export const setRole = internalMutation({
  args: { email: v.string(), role: roleValidator },
  handler: async (ctx, { email, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email.toLowerCase()))
      .first();
    if (!user) {
      throw new Error(`No user with email ${email}. Sign in once first.`);
    }
    await ctx.db.patch(user._id, { role });
    return `${user.name} is now ${role}`;
  },
});
