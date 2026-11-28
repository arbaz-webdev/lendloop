"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight text-stone-900">
      <svg aria-hidden viewBox="0 0 24 24" className="size-6 text-emerald-700" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        <path d="M7 12a5 5 0 0 1 5-5h4" />
        <path d="m14 4 3 3-3 3" />
        <path d="M17 12a5 5 0 0 1-5 5H8" />
        <path d="m10 20-3-3 3-3" />
      </svg>
      LendLoop
    </span>
  );
}

const LINKS = [
  { href: "/browse", label: "Browse" },
  { href: "/listings", label: "My listings" },
  { href: "/requests", label: "My requests" },
  { href: "/incoming", label: "Incoming" },
];

/** Creates/refreshes the Convex user row once the Clerk session reaches Convex. */
function EnsureUser() {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  useEffect(() => {
    if (isAuthenticated) void store({});
  }, [isAuthenticated, store]);
  return null;
}

function Nav() {
  const pathname = usePathname();
  const me = useQuery(api.users.me);
  const links = me?.role === "admin" ? [...LINKS, { href: "/admin", label: "Admin" }] : LINKS;
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto text-sm">
      {links.map((l) => {
        const active = pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 font-medium transition-colors ${
              active ? "bg-emerald-50 text-emerald-800" : "text-stone-600 hover:bg-stone-100"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" aria-label="LendLoop home">
          <Logo />
        </Link>
        <Show when="signed-in">
          <EnsureUser />
          <div className="order-last w-full sm:order-none sm:w-auto sm:flex-1">
            <Nav />
          </div>
          <div className="ml-auto sm:ml-0">
            <UserButton />
          </div>
        </Show>
        <Show when="signed-out">
          <div className="ml-auto">
            <SignInButton mode="modal">
              <button className="rounded-lg bg-emerald-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-800">
                Sign in
              </button>
            </SignInButton>
          </div>
        </Show>
      </div>
    </header>
  );
}
