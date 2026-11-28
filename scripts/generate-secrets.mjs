// Creates .env.convex (Convex deployment env) and n8n/.env (n8n container env)
// with freshly generated, MATCHING HMAC secrets. Never overwrites existing files.
//
//   npm run setup:secrets
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

const secret = () => randomBytes(32).toString("hex");
const n8nHmac = secret();
const convexHmac = secret();

function create(path, contents) {
  if (existsSync(path)) {
    console.log(`• ${path} already exists — left untouched`);
    return;
  }
  writeFileSync(path, contents, { mode: 0o600 });
  console.log(`✓ created ${path}`);
}

create(
  ".env.convex",
  `# Environment variables for the CONVEX deployment (not for Next.js).
# Push them with:  npm run setup:convex-env   (wraps \`npx convex env set\`)
# This file is git-ignored. Do not commit it.

# Clerk → Configure → JWT templates → "convex" → Issuer  (or Clerk's Convex integration page)
CLERK_JWT_ISSUER_DOMAIN=https://YOUR-APP.clerk.accounts.dev

# n8n production webhook URL for workflow 1 (must be reachable from Convex — see README)
N8N_WEBHOOK_URL=http://localhost:5678/webhook/lendloop-loan-events

# Convex → n8n signing secret (n8n verifies with the same value)
N8N_HMAC_SECRET=${n8nHmac}
# n8n → Convex signing secret (Convex verifies with the same value)
CONVEX_HMAC_SECRET=${convexHmac}

# Comma-separated emails that become admin on sign-in (verified emails only)
ADMIN_EMAILS=you@example.com
`,
);

create(
  "n8n/.env",
  `# Environment for the n8n container (docker compose). Git-ignored. Do not commit.
N8N_HMAC_SECRET=${n8nHmac}
CONVEX_HMAC_SECRET=${convexHmac}

# Your Convex HTTP actions URL (Convex dashboard → Settings → URL & Deploy Key → "HTTP Actions URL")
CONVEX_SITE_URL=https://YOUR-DEPLOYMENT.convex.site

# Used in notification links
LENDLOOP_APP_URL=http://localhost:3000

# Encrypts n8n's credential store
N8N_ENCRYPTION_KEY=${secret()}
GENERIC_TIMEZONE=UTC
`,
);

console.log("\nNext: fill in the placeholders (YOUR-APP / YOUR-DEPLOYMENT / ADMIN_EMAILS), then run `npm run setup:convex-env`.");
