import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { todayUTC } from "./lib/dates";
import type { Category, Condition } from "./lib/validators";

/**
 * Demo data (internal = CLI/dashboard only):
 *   npx convex run seed:demo
 *   npx convex run seed:overdueLoan '{"borrowerEmail":"you@example.com"}'
 */

const DEMO_TOOLS: { owner: number; name: string; category: Category; condition: Condition; description: string }[] = [
  { owner: 0, name: "Cordless drill (18V)", category: "power_tools", condition: "good", description: "Two batteries and a basic bit set included." },
  { owner: 0, name: "Extension ladder (6 m)", category: "ladders", condition: "good", description: "Aluminium, fits in an estate car with the seats down." },
  { owner: 1, name: "Pressure washer", category: "cleaning", condition: "fair", description: "Great for patios. Bring your own extension lead." },
  { owner: 1, name: "Hedge trimmer", category: "garden", condition: "new", description: "Electric, 60 cm blade." },
  { owner: 2, name: "4-person tent", category: "camping", condition: "good", description: "Pegs and footprint included. Please dry before returning." },
  { owner: 2, name: "Socket wrench set", category: "hand_tools", condition: "worn", description: "Metric 8–24 mm. A couple of sockets are missing." },
  { owner: 2, name: "Stand mixer", category: "kitchen", condition: "good", description: "Dough hook, whisk and paddle." },
];

const DEMO_USERS = [
  { name: "Amira Demo", email: "amira.demo@example.com", trustedLender: true },
  { name: "Ben Demo", email: "ben.demo@example.com", trustedLender: false },
  { name: "Chen Demo", email: "chen.demo@example.com", trustedLender: false },
];

export const demo = internalMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", DEMO_USERS[0].email))
      .first();
    if (existing) return "Demo data already present.";

    const ids: Id<"users">[] = [];
    for (const u of DEMO_USERS) {
      ids.push(
        await ctx.db.insert("users", {
          tokenIdentifier: `seed|${u.email}`, // can never match a real Clerk token
          name: u.name,
          email: u.email,
          role: "user",
          trustedLender: u.trustedLender,
        }),
      );
    }
    for (const t of DEMO_TOOLS) {
      const { owner, ...fields } = t;
      await ctx.db.insert("tools", { ...fields, ownerId: ids[owner] });
    }
    return `Seeded ${DEMO_USERS.length} demo lenders and ${DEMO_TOOLS.length} tools.`;
  },
});

/** Creates an approved loan that ended 3 days ago, to exercise the overdue workflow. */
export const overdueLoan = internalMutation({
  args: { borrowerEmail: v.string() },
  handler: async (ctx, { borrowerEmail }) => {
    const borrower = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", borrowerEmail.toLowerCase()))
      .first();
    if (!borrower) throw new Error("Sign in with that email once first.");
    const tool = (await ctx.db.query("tools").collect()).find(
      (t) => t.ownerId !== borrower._id,
    );
    if (!tool) throw new Error("Run seed:demo first.");

    const day = (offset: number) => todayUTC(Date.now() + offset * 86_400_000);
    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      toolName: tool.name,
      lenderId: tool.ownerId,
      borrowerId: borrower._id,
      startDate: day(-7),
      endDate: day(-3),
      status: "approved",
      decidedAt: Date.now() - 7 * 86_400_000,
    });
    return `Overdue loan ${loanId} created for ${borrower.name} (${tool.name}).`;
  },
});
