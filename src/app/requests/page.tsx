"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { api } from "../../../convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";
import { Button, EmptyState, ErrorText, Loading, PageHeader, useRunner } from "@/components/ui";

type MyLoan = NonNullable<FunctionReturnType<typeof api.loans.mine>>[number];

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.mine);

  return (
    <>
      <PageHeader title="My requests" subtitle="Things you've asked to borrow." />
      {loans == null ? (
        <Loading />
      ) : loans.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/browse" className="text-emerald-700 underline">
            Browse tools
          </Link>{" "}
          to find something to borrow.
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <MyRequestRow key={loan._id} loan={loan} />
          ))}
        </div>
      )}
    </>
  );
}

function MyRequestRow({ loan }: { loan: MyLoan }) {
  const cancel = useMutation(api.loans.cancel);
  const { run, pending, error } = useRunner();
  return (
    <LoanCard
      loan={loan}
      party={`Lent by ${loan.lenderFirstName}`}
      error={<ErrorText>{error}</ErrorText>}
      actions={
        loan.status === "pending" && (
          <Button variant="secondary" disabled={pending} onClick={() => run(() => cancel({ loanId: loan._id }))}>
            Cancel request
          </Button>
        )
      }
    />
  );
}
