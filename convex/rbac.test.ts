import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { day, setup, signIn } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubEnv("ADMIN_EMAILS", "admin@example.com");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const drill = {
  name: "Cordless drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "18V with two batteries",
};

async function world() {
  const t = setup();
  const lender = await signIn(t, "Lena Lender", "lena@example.com");
  const borrower = await signIn(t, "Bo Borrower", "bo@example.com");
  const stranger = await signIn(t, "Sam Stranger", "sam@example.com");
  const admin = await signIn(t, "Ada Admin", "admin@example.com");
  const toolId = await lender.as.mutation(api.tools.create, drill);
  return { t, lender, borrower, stranger, admin, toolId };
}

describe("users", () => {
  test("new users are plain users; ADMIN_EMAILS bootstraps admins", async () => {
    const { lender, admin } = await world();
    expect((await lender.as.query(api.users.me, {}))?.role).toBe("user");
    expect((await admin.as.query(api.users.me, {}))?.role).toBe("admin");
  });

  test("signed-out callers can't write", async () => {
    const t = setup();
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow(/sign in/i);
  });
});

describe("public listing (data minimisation)", () => {
  test("exposes only name + category of available tools", async () => {
    const { t } = await world();
    const list = await t.query(api.tools.listPublic, {});
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0]).sort()).toEqual(["_id", "category", "name"]);
  });
});

describe("listing ownership", () => {
  test("only the owner can edit; admins cannot edit others' listings", async () => {
    const { lender, stranger, admin, toolId } = await world();
    await expect(
      stranger.as.mutation(api.tools.update, { toolId, ...drill, name: "Mine now" }),
    ).rejects.toThrow(/own listings/);
    await expect(
      admin.as.mutation(api.tools.update, { toolId, ...drill, name: "Edited" }),
    ).rejects.toThrow(/own listings/);
    await lender.as.mutation(api.tools.update, { toolId, ...drill, name: "Drill v2" });
  });

  test("non-owners can't delete; admins can remove any listing (audited)", async () => {
    const { t, stranger, admin, toolId } = await world();
    await expect(stranger.as.mutation(api.tools.remove, { toolId })).rejects.toThrow(
      /own listings/,
    );
    await admin.as.mutation(api.tools.remove, { toolId, reason: "spam" });
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(0);
    const health = await admin.as.query(api.admin.integrationHealth, {});
    expect(health.audit[0].action).toBe("tool.removed_by_admin");
  });
});

describe("borrowing", () => {
  test("can't borrow your own tool or past dates", async () => {
    const { lender, borrower, toolId } = await world();
    await expect(
      lender.as.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) }),
    ).rejects.toThrow(/own tool/);
    await expect(
      borrower.as.mutation(api.loans.request, { toolId, startDate: day(-2), endDate: day(1) }),
    ).rejects.toThrow(/past/);
  });

  test("only the lender can approve, decline or mark returned", async () => {
    const { lender, borrower, stranger, admin, toolId } = await world();
    const loanId = await borrower.as.mutation(api.loans.request, {
      toolId,
      startDate: day(0),
      endDate: day(3),
    });

    for (const actor of [borrower, stranger, admin]) {
      await expect(actor.as.mutation(api.loans.approve, { loanId })).rejects.toThrow(
        /tool's owner/,
      );
    }
    await lender.as.mutation(api.loans.approve, { loanId });
    await expect(borrower.as.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(
      /tool's owner/,
    );
    await lender.as.mutation(api.loans.markReturned, { loanId });
    const [mine] = (await borrower.as.query(api.loans.mine, {}))!;
    expect(mine.status).toBe("returned");
  });

  test("approved dates can't be double-booked", async () => {
    const { lender, borrower, stranger, toolId } = await world();
    const first = await borrower.as.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(4),
    });
    const second = await stranger.as.mutation(api.loans.request, {
      toolId,
      startDate: day(3),
      endDate: day(5),
    });
    await lender.as.mutation(api.loans.approve, { loanId: first });
    await expect(lender.as.mutation(api.loans.approve, { loanId: second })).rejects.toThrow(
      /already approved/,
    );
  });

  test("only the borrower can cancel their pending request", async () => {
    const { lender, borrower, toolId } = await world();
    const loanId = await borrower.as.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(2),
    });
    await expect(lender.as.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      /your own requests/,
    );
    await borrower.as.mutation(api.loans.cancel, { loanId });
  });

  test("incoming/mine views only show the caller's own loans", async () => {
    const { lender, borrower, stranger, toolId } = await world();
    await borrower.as.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    expect(await lender.as.query(api.loans.incoming, {})).toHaveLength(1);
    expect(await borrower.as.query(api.loans.mine, {})).toHaveLength(1);
    expect(await stranger.as.query(api.loans.incoming, {})).toHaveLength(0);
    expect(await stranger.as.query(api.loans.mine, {})).toHaveLength(0);
  });
});

describe("admin-only functions", () => {
  test("regular users get FORBIDDEN even when calling Convex directly", async () => {
    const { lender, stranger } = await world();
    await expect(stranger.as.query(api.admin.allLoans, {})).rejects.toThrow(/Only admins/);
    await expect(stranger.as.query(api.admin.integrationHealth, {})).rejects.toThrow(
      /Only admins/,
    );
    await expect(
      stranger.as.mutation(api.admin.setTrustedLender, {
        userId: lender.userId,
        trusted: true,
      }),
    ).rejects.toThrow(/Only admins/);
  });

  test("admins can mark a Trusted Lender and see all loans", async () => {
    const { lender, borrower, admin, toolId } = await world();
    await borrower.as.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await admin.as.mutation(api.admin.setTrustedLender, { userId: lender.userId, trusted: true });
    const tools = (await borrower.as.query(api.tools.browse, {}))!;
    expect(tools[0].owner).toEqual({ firstName: "Lena", trustedLender: true });
    expect(await admin.as.query(api.admin.allLoans, {})).toHaveLength(1);
  });
});
