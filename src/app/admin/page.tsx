"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Loading,
  PageHeader,
  StatusBadge,
  TrustedBadge,
  useRunner,
} from "@/components/ui";
import { CATEGORY_LABELS, formatRange, timeAgo } from "@/lib/format";

const TABS = ["Loans", "Members", "Listings", "Integration health"] as const;
type Tab = (typeof TABS)[number];

/**
 * Admin console. The nav link is only shown to admins, but that's cosmetic:
 * every query below calls requireAdmin() in Convex and throws for anyone else.
 */
export default function AdminPage() {
  const me = useQuery(api.users.me);
  const [tab, setTab] = useState<Tab>("Loans");

  if (me === undefined) return <Loading />;
  if (me?.role !== "admin") {
    return <EmptyState title="Admins only">You don&apos;t have access to this page.</EmptyState>;
  }

  return (
    <>
      <PageHeader title="Admin" subtitle="Moderate listings, review loans and watch the automations." />
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-stone-200" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t ? "border-emerald-700 text-emerald-800" : "border-transparent text-stone-500 hover:text-stone-800"
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "Loans" && <LoansTab />}
      {tab === "Members" && <MembersTab />}
      {tab === "Listings" && <ListingsTab />}
      {tab === "Integration health" && <HealthTab />}
    </>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">{children}</tbody>
      </table>
    </div>
  );
}

const td = "px-3 py-2 align-top";

function LoansTab() {
  const loans = useQuery(api.admin.allLoans, {});
  if (!loans) return <Loading />;
  if (loans.length === 0) return <EmptyState title="No loans yet" />;
  return (
    <Table head={["Tool", "Lender", "Borrower", "Dates", "Status", "Last automation"]}>
      {loans.map((l) => (
        <tr key={l._id}>
          <td className={`${td} font-medium`}>{l.toolName}</td>
          <td className={td}>{l.lender}</td>
          <td className={td}>{l.borrower}</td>
          <td className={`${td} whitespace-nowrap`}>{formatRange(l.startDate, l.endDate)}</td>
          <td className={td}>
            <StatusBadge status={l.status} overdue={l.overdue} />
          </td>
          <td className={`${td} text-xs text-stone-500`}>
            {l.lastActivity ? (
              <span className={l.lastActivity.status === "failed" ? "text-red-700" : undefined}>
                {l.lastActivity.summary} · {timeAgo(l.lastActivity.at)}
              </span>
            ) : (
              "—"
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}

function MembersTab() {
  const users = useQuery(api.admin.users);
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const { run, pending, error } = useRunner();
  if (!users) return <Loading />;
  return (
    <div className="space-y-2">
      <ErrorText>{error}</ErrorText>
      <Table head={["Member", "Email", "Role", "Listings", "Trusted Lender"]}>
        {users.map((u) => (
          <tr key={u._id}>
            <td className={`${td} font-medium`}>{u.name}</td>
            <td className={`${td} text-stone-500`}>{u.email ?? "—"}</td>
            <td className={td}>{u.role === "admin" ? <Badge tone="blue">Admin</Badge> : "Member"}</td>
            <td className={td}>{u.listingCount}</td>
            <td className={td}>
              <div className="flex items-center gap-2">
                {u.trustedLender && <TrustedBadge />}
                <Button
                  variant={u.trustedLender ? "ghost" : "secondary"}
                  className="!px-2.5 !py-1 text-xs"
                  disabled={pending}
                  onClick={() => run(() => setTrusted({ userId: u._id, trusted: !u.trustedLender }))}
                >
                  {u.trustedLender ? "Revoke" : "Mark trusted"}
                </Button>
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function ListingsTab() {
  const tools = useQuery(api.admin.allListings);
  const remove = useMutation(api.tools.remove);
  const { run, pending, error } = useRunner();
  if (!tools) return <Loading />;
  if (tools.length === 0) return <EmptyState title="No listings" />;

  async function onRemove(toolId: Id<"tools">, name: string) {
    const reason = prompt(`Remove "${name}"? Optional reason (kept in the audit log):`);
    if (reason === null) return;
    await run(() => remove({ toolId, reason: reason || undefined }));
  }

  return (
    <div className="space-y-2">
      <ErrorText>{error}</ErrorText>
      <Table head={["Tool", "Category", "Owner", "Listed", ""]}>
        {tools.map((t) => (
          <tr key={t._id}>
            <td className={`${td} font-medium`}>{t.name}</td>
            <td className={td}>{CATEGORY_LABELS[t.category]}</td>
            <td className={td}>{t.owner}</td>
            <td className={`${td} text-stone-500`}>{timeAgo(t.createdAt)}</td>
            <td className={`${td} text-right`}>
              <Button variant="danger" className="!px-2.5 !py-1 text-xs" disabled={pending} onClick={() => onRemove(t._id, t.name)}>
                Remove
              </Button>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function HealthTab() {
  const health = useQuery(api.admin.integrationHealth);
  const retry = useMutation(api.admin.retryDelivery);
  const { run, pending, error } = useRunner();
  if (!health) return <Loading />;
  const c = health.recentCounts;

  return (
    <div className="space-y-8">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Delivered" value={c.delivered} tone="text-emerald-700" />
        <Stat label="Retrying" value={c.pending} tone="text-amber-700" />
        <Stat label="Failed" value={c.failed} tone="text-red-700" />
        <Stat label="Skipped (n8n not configured)" value={c.skipped} tone="text-stone-500" />
      </div>
      <p className="-mt-5 text-xs text-stone-400">Last 20 outbound webhook deliveries (Convex → n8n).</p>

      <section>
        <h2 className="mb-3 font-semibold text-stone-900">Failed deliveries</h2>
        <ErrorText>{error}</ErrorText>
        {health.failedDeliveries.length === 0 ? (
          <p className="text-sm text-stone-400">None — every event reached n8n.</p>
        ) : (
          <div className="space-y-2">
            {health.failedDeliveries.map((d) => (
              <Card key={d._id} className="flex flex-wrap items-center justify-between gap-3 border-red-200">
                <div className="text-sm">
                  <span className="font-mono text-xs">{d.type}</span> · {d.attempts} attempts · {timeAgo(d.at)}
                  <p className="text-xs text-red-700">{d.lastError}</p>
                </div>
                <Button variant="secondary" disabled={pending} onClick={() => run(() => retry({ deliveryId: d._id }))}>
                  Retry now
                </Button>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold text-stone-900">Workflow errors</h2>
        {health.errors.length === 0 ? (
          <p className="text-sm text-stone-400">No errors reported by n8n or the outbox.</p>
        ) : (
          <Table head={["When", "Source", "Workflow / node", "Message"]}>
            {health.errors.map((e) => (
              <tr key={e._id}>
                <td className={`${td} whitespace-nowrap text-stone-500`}>{timeAgo(e.at)}</td>
                <td className={td}>
                  <Badge tone={e.source === "n8n" ? "amber" : "red"}>{e.source}</Badge>
                </td>
                <td className={td}>
                  {e.workflow}
                  {e.node && <span className="block text-xs text-stone-400">{e.node}</span>}
                  {e.executionId && <span className="block text-xs text-stone-400">execution #{e.executionId}</span>}
                </td>
                <td className={`${td} text-red-700`}>{e.message}</td>
              </tr>
            ))}
          </Table>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold text-stone-900">Admin audit log</h2>
        {health.audit.length === 0 ? (
          <p className="text-sm text-stone-400">No admin actions yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {health.audit.map((a) => (
              <li key={a._id} className="text-stone-600">
                <span className="text-stone-400">{timeAgo(a.at)}</span> · {a.actor} · <span className="font-mono text-xs">{a.action}</span>{" "}
                {a.detail}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <Card>
      <p className={`text-2xl font-semibold ${tone}`}>{value}</p>
      <p className="text-xs text-stone-500">{label}</p>
    </Card>
  );
}
