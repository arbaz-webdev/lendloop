/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

export const modules = import.meta.glob("./**/*.*s");

export function setup() {
  return convexTest(schema, modules);
}

export type T = ReturnType<typeof setup>;

/** Signs in a fake Clerk identity and provisions the user row. */
export async function signIn(t: T, name: string, email: string) {
  const as = t.withIdentity({
    subject: email,
    tokenIdentifier: `test|${email}`,
    name,
    email,
    emailVerified: true,
  });
  const userId = await as.mutation(api.users.store, {});
  return { as, userId };
}

export function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}
