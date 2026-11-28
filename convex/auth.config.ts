import type { AuthConfig } from "convex/server";

/**
 * Convex trusts JWTs issued by our Clerk instance for the "convex" audience.
 * CLERK_JWT_ISSUER_DOMAIN is set on the Convex deployment
 * (`npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev`).
 */
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
