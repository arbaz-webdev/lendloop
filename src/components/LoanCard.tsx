"use client";

import type { ReactNode } from "react";
import type { LoanStatus } from "../../convex/lib/validators";
import { formatRange, timeAgo } from "@/lib/format";
import { ActivityList, Card, StatusBadge, type ActivityItem } from "./ui";

export type LoanSummary = {
  toolName: string;
  startDate: string;
  endDate: string;
  status: LoanStatus;
  overdue: boolean;
  message?: string;
  requestedAt: number;
  activity: ActivityItem[];
};

export function LoanCard({
  loan,
  party,
  actions,
  error,
}: {
  loan: LoanSummary;
  /** e.g. "From Bo" or "Lent by Amira" */
  party: string;
  actions?: ReactNode;
  error?: ReactNode;
}) {
  return (
    <Card className={loan.overdue ? "border-red-200" : undefined}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-stone-900">{loan.toolName}</h3>
            <StatusBadge status={loan.status} overdue={loan.overdue} />
          </div>
          <p className="mt-1 text-sm text-stone-600">
            {formatRange(loan.startDate, loan.endDate)} · {party}
          </p>
          <p className="text-xs text-stone-400">Requested {timeAgo(loan.requestedAt)}</p>
          {loan.message && (
            <p className="mt-2 rounded-lg bg-stone-50 px-3 py-2 text-sm italic text-stone-600">
              “{loan.message}”
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {error && <div className="mt-2">{error}</div>}
      <ActivityList items={loan.activity} />
    </Card>
  );
}
