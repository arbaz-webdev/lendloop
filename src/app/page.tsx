"use client";

import { Show, SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "../../convex/_generated/api";
import { Badge, EmptyState, Loading } from "@/components/ui";
import { CATEGORY_LABELS } from "@/lib/format";

/** Public landing page: read-only, name + category only, no owner details. */
export default function Home() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <div className="space-y-10">
      <section className="rounded-2xl bg-gradient-to-br from-emerald-800 to-emerald-950 px-6 py-12 text-white sm:px-10">
        <p className="text-sm font-medium uppercase tracking-widest text-emerald-200">LendLoop</p>
        <h1 className="mt-2 max-w-xl text-3xl font-semibold tracking-tight sm:text-4xl">
          Borrow what you need. Lend what you don&apos;t.
        </h1>
        <p className="mt-3 max-w-lg text-emerald-100">
          A neighborhood board for drills, ladders, tents and everything else that spends most of its
          life in a cupboard.
        </p>
        <div className="mt-6">
          <Show when="signed-out">
            <SignInButton mode="modal" forceRedirectUrl="/browse">
              <button className="rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-emerald-900 shadow hover:bg-emerald-50">
                Sign in to lend or borrow
              </button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <Link
              href="/browse"
              className="inline-block rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-emerald-900 shadow hover:bg-emerald-50"
            >
              Go to the board →
            </Link>
          </Show>
        </div>
      </section>

      <section>
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold text-stone-900">Available right now</h2>
          {tools && <span className="text-sm text-stone-500">{tools.length} tools</span>}
        </div>
        {tools === undefined ? (
          <Loading />
        ) : tools.length === 0 ? (
          <EmptyState title="Nothing listed yet">Be the first to lend something.</EmptyState>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((t) => (
              <li
                key={t._id}
                className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3"
              >
                <span className="font-medium text-stone-800">{t.name}</span>
                <Badge>{CATEGORY_LABELS[t.category]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
