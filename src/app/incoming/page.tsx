"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";
import { Button, EmptyState, ErrorText, Loading, PageHeader, useRunner } from "@/components/ui";

type IncomingLoan = NonNullable<FunctionReturnType<typeof api.loans.incoming>>[number];

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);

  if (loans == null) {
    return (
      <>
        <PageHeader title="Incoming requests" />
        <Loading />
      </>
    );
  }

  const pending = loans.filter((l) => l.status === "pending");
  const active = loans.filter((l) => l.status === "approved");
  const history = loans.filter((l) => l.status !== "pending" && l.status !== "approved");

  return (
    <>
      <PageHeader title="Incoming requests" subtitle="Requests to borrow your tools." />
      {loans.length === 0 ? (
        <EmptyState title="No requests yet">When a neighbor asks to borrow one of your tools, it shows up here.</EmptyState>
      ) : (
        <div className="space-y-8">
          <Section title="Waiting for you" count={pending.length} empty="Nothing to approve right now.">
            {pending.map((l) => (
              <IncomingRow key={l._id} loan={l} />
            ))}
          </Section>
          <Section title="Currently lent out" count={active.length} empty="None of your tools are out on loan.">
            {active.map((l) => (
              <IncomingRow key={l._id} loan={l} />
            ))}
          </Section>
          {history.length > 0 && (
            <Section title="History" count={history.length}>
              {history.map((l) => (
                <IncomingRow key={l._id} loan={l} />
              ))}
            </Section>
          )}
        </div>
      )}
    </>
  );
}

function Section({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty?: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
        {title} <span className="text-stone-400">({count})</span>
      </h2>
      {count === 0 && empty ? <p className="text-sm text-stone-400">{empty}</p> : <div className="space-y-3">{children}</div>}
    </section>
  );
}

function IncomingRow({ loan }: { loan: IncomingLoan }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const { run, pending, error } = useRunner();
  const args = { loanId: loan._id };

  return (
    <LoanCard
      loan={loan}
      party={`From ${loan.borrowerFirstName}`}
      error={<ErrorText>{error}</ErrorText>}
      actions={
        loan.status === "pending" ? (
          <>
            <Button disabled={pending} onClick={() => run(() => approve(args))}>
              Approve
            </Button>
            <Button variant="secondary" disabled={pending} onClick={() => run(() => decline(args))}>
              Decline
            </Button>
          </>
        ) : loan.status === "approved" ? (
          <Button variant="secondary" disabled={pending} onClick={() => run(() => markReturned(args))}>
            Mark returned
          </Button>
        ) : null
      }
    />
  );
}
