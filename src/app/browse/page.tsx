"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CATEGORIES, type Category } from "../../../convex/lib/validators";
import {
  AvailabilityBadge,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Loading,
  PageHeader,
  TrustedBadge,
  inputClass,
  useRunner,
} from "@/components/ui";
import { CATEGORY_LABELS, CONDITION_LABELS, formatRange, todayUTC } from "@/lib/format";

export default function BrowsePage() {
  const [category, setCategory] = useState<Category | undefined>();
  const tools = useQuery(api.tools.browse, { category });

  return (
    <>
      <PageHeader title="Browse tools" subtitle="Everything your neighbors are lending." />

      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Filter by category">
        <FilterPill active={!category} onClick={() => setCategory(undefined)}>
          All
        </FilterPill>
        {CATEGORIES.map((c) => (
          <FilterPill key={c} active={category === c} onClick={() => setCategory(c)}>
            {CATEGORY_LABELS[c]}
          </FilterPill>
        ))}
      </div>

      {tools == null ? (
        <Loading />
      ) : tools.length === 0 ? (
        <EmptyState title={category ? `No ${CATEGORY_LABELS[category].toLowerCase()} yet` : "No tools listed yet"}>
          <Link href="/listings" className="text-emerald-700 underline">
            List something you own
          </Link>
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} />
          ))}
        </div>
      )}
    </>
  );
}

function FilterPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
        active ? "bg-emerald-700 text-white" : "border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
      }`}
    >
      {children}
    </button>
  );
}

type BrowseTool = NonNullable<FunctionReturnType<typeof api.tools.browse>>[number];

function ToolCard({ tool }: { tool: BrowseTool }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-stone-900">{tool.name}</h3>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge>{CATEGORY_LABELS[tool.category]}</Badge>
            <Badge>{CONDITION_LABELS[tool.condition]}</Badge>
          </div>
        </div>
        <AvailabilityBadge availability={tool.availability} />
      </div>
      {tool.description && <p className="mt-3 text-sm text-stone-600">{tool.description}</p>}
      {tool.upcoming.length > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          Booked: {tool.upcoming.map((r) => formatRange(r.startDate, r.endDate)).join(", ")}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-3">
        <span className="flex items-center gap-2 text-sm text-stone-500">
          {tool.isMine ? "Your listing" : <>Lent by {tool.owner.firstName}</>}
          {tool.owner.trustedLender && <TrustedBadge />}
        </span>
        {!tool.isMine &&
          (tool.hasPendingRequest ? (
            <Link href="/requests" className="text-sm font-medium text-amber-700">
              Request pending →
            </Link>
          ) : (
            !open && (
              <Button onClick={() => setOpen(true)}>Request to borrow</Button>
            )
          ))}
      </div>
      {open && <BorrowForm toolId={tool._id} onDone={() => setOpen(false)} />}
    </Card>
  );
}

function BorrowForm({ toolId, onDone }: { toolId: Id<"tools">; onDone: () => void }) {
  const today = todayUTC();
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [message, setMessage] = useState("");
  const request = useMutation(api.loans.request);
  const { run, pending, error } = useRunner();

  return (
    <form
      className="mt-4 space-y-3 rounded-lg bg-stone-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const id = await run(() => request({ toolId, startDate, endDate, message: message || undefined }));
        if (id) onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="From">
          <input
            type="date"
            required
            min={today}
            value={startDate}
            onChange={(e) => {
              setStart(e.target.value);
              if (e.target.value > endDate) setEnd(e.target.value);
            }}
            className={inputClass}
          />
        </Field>
        <Field label="Until">
          <input
            type="date"
            required
            min={startDate}
            value={endDate}
            onChange={(e) => setEnd(e.target.value)}
            className={inputClass}
          />
        </Field>
      </div>
      <Field label="Note to the lender (optional)" hint="Only the lender sees this. Don't share personal contact details.">
        <textarea
          rows={2}
          maxLength={300}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={inputClass}
          placeholder="e.g. Need it for a weekend shelf project"
        />
      </Field>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send request"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
