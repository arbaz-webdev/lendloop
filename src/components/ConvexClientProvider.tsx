"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import type { ReactNode } from "react";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const convex = convexUrl ? new ConvexReactClient(convexUrl) : null;

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  if (!convex) {
    return (
      <main className="mx-auto max-w-xl p-8">
        <h1 className="text-xl font-semibold">LendLoop isn&apos;t configured yet</h1>
        <p className="mt-2 text-sm text-stone-600">
          Set <code>NEXT_PUBLIC_CONVEX_URL</code> in <code>.env.local</code> (running{" "}
          <code>npx convex dev</code> writes it for you), then restart the dev server.
          See the README&apos;s &quot;Local setup&quot; section.
        </p>
      </main>
    );
  }
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      {children}
    </ConvexProviderWithClerk>
  );
}
