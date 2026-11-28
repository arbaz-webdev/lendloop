"use client";

import { useState } from "react";
import { CATEGORIES, CONDITIONS, LIMITS, type Category, type Condition } from "../../convex/lib/validators";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";
import { Button, ErrorText, Field, inputClass, useRunner } from "./ui";

export type ToolInput = {
  name: string;
  category: Category;
  condition: Condition;
  description: string;
};

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export function ToolForm({
  initial = EMPTY,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (value: ToolInput) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState<ToolInput>(initial);
  const { run, pending, error } = useRunner();
  const set = <K extends keyof ToolInput>(key: K, v: ToolInput[K]) => setValue((s) => ({ ...s, [key]: v }));

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(async () => {
          await onSubmit(value);
          return true;
        });
        if (ok && initial === EMPTY) setValue(EMPTY);
      }}
    >
      <Field label="Name">
        <input
          required
          minLength={LIMITS.toolName.min}
          maxLength={LIMITS.toolName.max}
          value={value.name}
          onChange={(e) => set("name", e.target.value)}
          className={inputClass}
          placeholder="e.g. Cordless drill"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <select value={value.category} onChange={(e) => set("category", e.target.value as Category)} className={inputClass}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Condition">
          <select value={value.condition} onChange={(e) => set("condition", e.target.value as Condition)} className={inputClass}>
            {CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Short description" hint={`${value.description.length}/${LIMITS.description.max}`}>
        <textarea
          rows={3}
          maxLength={LIMITS.description.max}
          value={value.description}
          onChange={(e) => set("description", e.target.value)}
          className={inputClass}
          placeholder="What's included, anything borrowers should know"
        />
      </Field>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
