"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { ToolForm } from "@/components/ToolForm";
import {
  AvailabilityBadge,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Loading,
  PageHeader,
  useRunner,
} from "@/components/ui";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";

export default function ListingsPage() {
  const listings = useQuery(api.tools.myListings);
  const create = useMutation(api.tools.create);
  const [showForm, setShowForm] = useState(false);

  return (
    <>
      <PageHeader
        title="My listings"
        subtitle="Tools you're lending to the neighborhood."
        action={!showForm && <Button onClick={() => setShowForm(true)}>+ List a tool</Button>}
      />

      {showForm && (
        <Card className="mb-6">
          <h2 className="mb-4 font-semibold text-stone-900">List a tool</h2>
          <ToolForm
            submitLabel="Publish listing"
            onSubmit={async (v) => {
              await create(v);
              setShowForm(false);
            }}
            onCancel={() => setShowForm(false)}
          />
        </Card>
      )}

      {listings == null ? (
        <Loading />
      ) : listings.length === 0 ? (
        !showForm && (
          <EmptyState title="You haven't listed anything yet">
            Got a drill or ladder gathering dust? List it in under a minute.
          </EmptyState>
        )
      ) : (
        <div className="space-y-3">
          {listings.map((tool) => (
            <ListingRow key={tool._id} tool={tool} />
          ))}
        </div>
      )}
    </>
  );
}

type Listing = NonNullable<FunctionReturnType<typeof api.tools.myListings>>[number];

function ListingRow({ tool }: { tool: Listing }) {
  const [editing, setEditing] = useState(false);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const { run, pending, error } = useRunner();

  if (editing) {
    return (
      <Card>
        <ToolForm
          initial={{ name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }}
          submitLabel="Save changes"
          onSubmit={async (v) => {
            await update({ toolId: tool._id, ...v });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-stone-900">{tool.name}</h3>
            <AvailabilityBadge availability={tool.availability} />
            {tool.pendingCount > 0 && (
              <Link href="/incoming">
                <Badge tone="amber">
                  {tool.pendingCount} pending request{tool.pendingCount > 1 ? "s" : ""}
                </Badge>
              </Link>
            )}
          </div>
          <p className="mt-1 text-sm text-stone-500">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
          </p>
          {tool.description && <p className="mt-2 text-sm text-stone-600">{tool.description}</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button
            variant="danger"
            disabled={pending}
            onClick={() => {
              if (confirm(`Delete "${tool.name}"? Pending requests will be cancelled.`)) {
                void run(() => remove({ toolId: tool._id }));
              }
            }}
          >
            Delete
          </Button>
        </div>
      </div>
      <div className="mt-2">
        <ErrorText>{error}</ErrorText>
      </div>
    </Card>
  );
}
