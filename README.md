# LendLoop

**Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board with automated workflows. Built with **Next.js 16 (App Router) + TypeScript**, **Clerk** for auth, **Convex** for data and backend logic, and **n8n** for notifications and reminders.

- [What it does](#what-it-does)
- [Architecture](#architecture)
- [Local setup](#local-setup) (about 15 minutes)
- [Security & data-minimisation decisions](#security--data-minimisation-decisions)
- [Reliability & error handling](#reliability--error-handling)
- [Project layout](#project-layout)
- [What I'd change for production](#what-id-change-for-production)

---

## What it does

| Who | Can |
| --- | --- |
| **Anyone** | See the landing page and a read-only list of available tools (name + category only, no owner details), and sign in with Clerk. |
| **Signed-in user** | List a tool (name, category, condition, short description). Edit or delete **their own** listings. Browse every tool with live availability and filter by category. Request a tool for a date range. Approve or decline requests for **their own** tools. Mark a loan returned. Views: **My listings**, **My requests**, **Incoming requests**. |
| **Admin** | Remove any listing (written to an audit log), see all loans, mark a lender **Trusted Lender**, and view **Integration health** (webhook deliveries, retries, n8n errors), with a one-click retry for failed deliveries. |

Each loan shows its automation history (*"Lender notified of new request · 3 hours ago"*, *"Overdue reminder sent · 2 days ago"*). That history comes from n8n write-backs and the Convex outbox.

Loan lifecycle: `pending → approved → returned`. A request can also end as `declined`, or as `cancelled` (by the borrower, or because the listing was removed). Approved date ranges can't overlap, and an approved loan whose end date has passed is **overdue**.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js App Router<br/>client components]
  end
  Clerk[(Clerk)]
  subgraph Convex
    Q[queries / mutations<br/>RBAC in every handler]
    DB[(tables: users, tools, loans,<br/>automationEvents, webhookDeliveries,<br/>integrationErrors, auditLog)]
    OB[notifications.deliver<br/>outbox + retries]
    HTTP[HTTP actions<br/>/n8n/*  HMAC-verified]
  end
  subgraph n8n
    W1[WF1 Loan event notifications<br/>Webhook → verify → notify]
    W2[WF2 Daily overdue reminders<br/>Schedule → fetch → remind → write back]
    WE[Error handler]
  end

  UI -- sign in --> Clerk
  UI -- JWT (aud: convex) --> Q
  Q --> DB
  Q -- schedule --> OB
  OB -- "POST signed (N8N_HMAC_SECRET)" --> W1
  W2 -- "POST signed (CONVEX_HMAC_SECRET)" --> HTTP
  HTTP -- "signed response" --> W2
  WE -- "POST signed" --> HTTP
  HTTP --> DB
  W1 -. on failure .-> WE
  W2 -. on failure .-> WE
```

**Request flow (workflow 1).** A borrower calls `loans.request`. In **one transaction** the mutation checks permissions, inserts the loan, writes a `webhookDeliveries` row, and schedules `notifications.deliver`. That action builds a minimal payload, signs it, and POSTs it to the n8n webhook. n8n verifies the signature (or answers `401`), writes the message, sends it (a logged mock by default), and replies `200`. Convex then records *"Lender notified …"* on the loan. Approve, decline, cancel, return and listing removal all go through the same path.

**Overdue flow (workflow 2).** Every day at 09:00 n8n signs a request to `POST /n8n/overdue-loans`. Convex verifies it and returns overdue loans with a **signed** response. n8n checks that signature before acting, reminds each borrower, then signs a write-back to `POST /n8n/reminder-status` keyed by `overdue:<loanId>:<YYYY-MM-DD>`. Convex stores it **idempotently**, and loans already reminded today are left out of the next fetch.

**Why Convex HTTP actions and an outbox instead of calling n8n straight from the mutation?** Mutations can't do network I/O, and they shouldn't: the status change and the "send this event" record commit together, the HTTP call happens after the commit, and failures are retried rather than lost.

## Local setup

**You need:** Node 20.9+ (tested on Node 24), a free [Clerk](https://clerk.com) account, a free [Convex](https://convex.dev) account, and Docker (for n8n). Without Docker, `npx n8n` works too.

### 1. Install and create secrets

```bash
npm install
npm run setup:secrets      # writes .env.convex + n8n/.env with matching random HMAC secrets
```

### 2. Clerk

1. Create an application in the [Clerk dashboard](https://dashboard.clerk.com) with Email (and any social providers you want) enabled.
2. **API keys** → copy the publishable key and secret key into `.env.local` (`cp .env.example .env.local`).
3. Connect Clerk to Convex in one of two ways:
   - **JWT template:** Configure → **JWT templates** → **New template** → pick **Convex**. Keep the name `convex`, save, and copy the **Issuer** URL.
   - **Native integration:** open Clerk's Convex integration page (dashboard.clerk.com/apps/setup/convex), activate it, and copy the **Frontend API URL**.
4. Paste that URL into `.env.convex` as `CLERK_JWT_ISSUER_DOMAIN`, and put your email in `ADMIN_EMAILS`.

### 3. Convex

```bash
npx convex dev             # log in, create a project; writes CONVEX_DEPLOYMENT + NEXT_PUBLIC_CONVEX_URL to .env.local
                           # keep it running (it pushes functions on save)
# in a second terminal:
npm run setup:convex-env   # pushes .env.convex to the deployment (npx convex env set …)
npm run seed               # optional: 3 demo lenders + 7 tools
```

### 4. Run the app

```bash
npm run dev                # http://localhost:3000
```

Sign in with the email from `ADMIN_EMAILS` and the **Admin** tab appears. Any other account is a normal user. To promote someone later:

```bash
npx convex run users:setRole '{"email":"someone@example.com","role":"admin"}'
```

### 5. n8n

```bash
# put your Convex "HTTP Actions URL" (…convex.site) into n8n/.env as CONVEX_SITE_URL, then:
docker compose run --rm n8n-import   # imports n8n/workflows/*.json (IDs preserved, so error-workflow links work)
docker compose up -d n8n             # http://localhost:5678 — create the owner account on first visit
```

In the n8n UI, **activate/publish** *LendLoop – Loan event notifications* and *LendLoop – Daily overdue reminders*. The error handler doesn't need activating, because n8n calls it automatically.

**Convex has to be able to reach the n8n webhook.** A cloud Convex deployment can't call `localhost`, so pick one:

- **Tunnel** (simplest): `ngrok http 5678` or `cloudflared tunnel --url http://localhost:5678`. Set `N8N_WEBHOOK_URL=https://<tunnel>/webhook/lendloop-loan-events` in `.env.convex` and run `npm run setup:convex-env` again.
- **n8n Cloud**: import the three JSON files and set the same variables in the instance's environment.
- **Convex local deployment** (`npx convex dev --local`): Convex runs on your machine and can reach `http://localhost:5678` directly. From the n8n container, use `CONVEX_SITE_URL=http://host.docker.internal:3211`.

**Without Docker:** set the variables from `n8n/.env` and those under `environment:` in `docker-compose.yml` in your shell, then run `npx n8n import:workflow --separate --input=n8n/workflows` and `npx n8n start`.

### 6. Try the automations

1. Sign in as user A, list a tool. Sign in as user B (another browser or incognito) and request it. The n8n execution log shows the mock email, and the loan shows *"Lender notified of new request"*.
2. Approve as A. B gets the *approved* mock email.
3. Create an overdue loan for B (`npx convex run seed:overdueLoan '{"borrowerEmail":"b@example.com"}'`), open *Daily overdue reminders* in n8n and click **Run now (testing)**. B's request shows *"Overdue reminder sent · just now"*. Run it again and nothing new is sent.
4. To see the failure path, stop n8n and make a request. Admin → Integration health shows the delivery retrying, then **failed** with a **Retry now** button. Or break `CONVEX_SITE_URL` in n8n, and the error workflow's report appears under *Workflow errors* (once the URL is fixed).

### Scripts

| | |
| --- | --- |
| `npm run dev` / `npm run dev:convex` | Next.js / Convex dev servers |
| `npm test` | 26 tests (Vitest + `convex-test`): RBAC, HMAC, idempotency, retries, n8n Code-node scripts |
| `npm run typecheck` | Next + Convex TypeScript checks |
| `npm run build` | production build |
| `npm run n8n:build` | regenerate `n8n/workflows/*.json` from `n8n/code/*.js` |

## Security & data-minimisation decisions

**RBAC lives inside Convex, not the UI.**
- Every public mutation starts with `requireUser` / `requireAdmin` from `convex/lib/auth.ts`, then checks ownership against the database. The UI only hides buttons for convenience.
- Ownership rules:
  - `ownerId` always comes from the authenticated caller, never from the client.
  - Only the tool's owner can edit it.
  - The owner (or an admin) can delete it.
  - Only the lender can approve, decline or mark returned.
  - Only the borrower can cancel.
  - Admins can remove listings but not edit other people's. That's a moderation power, not impersonation.
- Roles can't be self-assigned. `users.store` derives identity from the verified Clerk JWT, and admin comes only from the server-side `ADMIN_EMAILS` env var (verified emails) or the internal `users:setRole` function, which can't be called from a browser.
- The `convex/rbac.test.ts` tests call functions directly as different identities to prove that a stranger, the borrower, or even an admin gets `FORBIDDEN` where they should.

**HMAC on every hop, both directions, with two secrets.**
- Header format: `X-LendLoop-Signature: sha256=HMAC(secret, "<timestamp>.<raw body>")`, plus `X-LendLoop-Timestamp`.
- Verification uses a constant-time comparison and a ±5-minute window, which blocks tampering and replay.
- Convex → n8n uses `N8N_HMAC_SECRET`. n8n → Convex uses `CONVEX_HMAC_SECRET`. Convex also signs its *responses*, so n8n never emails anyone based on unverified data.
- Separate secrets per direction mean a leaked verify key on one side can't be used to forge writes into the other.
- Unsigned or invalid calls get a generic `401`. The specific reason is logged server-side only.

**Secrets only in env.**
- Convex secrets are deployment env vars. n8n reads `$env.*` from `n8n/.env`.
- The exported workflow JSON contains no secrets, URLs or credentials. It's generated from `n8n/code/*.js`, so you can grep it.
- `.env.local`, `.env.convex` and `n8n/.env` are git-ignored, and `npm run setup:secrets` generates strong random values.

**Data minimisation.**
- **Public page:** the query returns exactly `_id`, `name` and `category`, and a test asserts the exact key set.
- **Signed-in views:** other members appear as a **first name** plus the Trusted Lender badge. No emails or surnames.
- **Notification payload (Convex → n8n):** event type, tool name, dates, and the *recipient's* first name and email, because that's all one message needs. No user IDs, nothing about the other party, no listing descriptions, no free-text notes. A test asserts the borrower's email and note never appear in the lender's payload.
- **Overdue payload:** loan ID, tool name, end date, days overdue, borrower first name and email. Nothing about the lender.
- **Outbox:** the delivery row stores only `loanId + event type`. The payload is rebuilt at send time, so PII isn't copied into another table.
- **n8n logs:** mock emails mask the address (`l***@example.com`).

**Input validation and abuse limits.**
- Arguments use Convex validators. Lengths, dates (no past starts, at most 30-day loans, at most 90 days ahead) and per-user listing caps are checked on the server.
- HTTP endpoints cap bodies at 16 KB and validate every field.
- The reminder write-back rejects an idempotency key that doesn't belong to the loan it names.

**Accountability.** Admin listing removals and Trusted Lender changes are written to `auditLog` and shown in the admin panel.

**How this maps to a healthcare or training context.**
- The same patterns apply to things like session bookings or practitioner records:
  - authorization enforced next to the data
  - signed, replay-protected integrations
  - the minimum PII per message
  - no PII duplicated into logs or queues
  - an audit trail for privileged actions
- What changes is the bar: encryption and data-residency choices, BAAs or DPAs with every processor (including whoever sends the emails), and shorter retention.

## Reliability & error handling

- **Convex → n8n:**
  - Outbox row and scheduled action.
  - Per-attempt timeout of 10 s.
  - **5 attempts** with backoff of 10 s, 1 min, 5 min and 30 min.
  - After the last attempt, the delivery is marked `failed`, an `integrationErrors` row is written, and a red "Notification failed" entry is added to the loan.
  - Admins see all of this under **Integration health** and can **Retry now**.
  - If n8n isn't configured, deliveries are marked `skipped`, so it's visible rather than silent.
- **n8n:**
  - The HTTP Request nodes retry 3× with a 5 s wait.
  - Both workflows name **LendLoop – Error handler** as their error workflow. It logs the failure and POSTs a signed report to `/n8n/workflow-error`, which shows in the admin panel.
  - A reminder that fails to send is still written back with status `failed`.
- **Idempotency:**
  - Reminder write-backs are keyed per loan per day. A duplicate is a no-op, and `failed → sent` is the only upgrade allowed.
  - Webhook events carry a stable `eventId` (the delivery row ID) across retries, and workflow 1 drops IDs it has already sent.

## Project layout

```
convex/
  schema.ts            tables + indexes
  lib/auth.ts          requireUser / requireAdmin / ownership checks
  lib/hmac.ts          sign / verify (Web Crypto)
  lib/outbox.ts        transactional enqueue of n8n events
  tools.ts, loans.ts   public API (RBAC in each handler)
  admin.ts             admin-only API
  notifications.ts     Convex → n8n delivery with retries
  http.ts              n8n → Convex endpoints (HMAC-verified)
  integrations.ts      internal functions behind http.ts
  users.ts, seed.ts    user provisioning, admin bootstrap, demo data
  *.test.ts            convex-test suites
src/
  proxy.ts             Clerk route protection (Next 16 "proxy", formerly middleware)
  app/                 / (public), /browse, /listings, /requests, /incoming, /admin
  components/          UI kit, header, forms, loan cards
n8n/
  code/*.js            Code-node scripts (source of truth)
  build-workflows.mjs  → workflows/*.json (the exports to import)
  n8n-code.test.ts     runs the scripts against Convex's signing code
docker-compose.yml     self-hosted n8n + one-off importer
scripts/               secret generation + pushing Convex env
```

## What I'd change for production

- **Real delivery channel.** Swap the mock Code nodes for an email provider (Postmark or SES) through n8n credentials, add per-user notification preferences and unsubscribe, and template the messages.
- **Secrets.**
  - Move n8n secrets from `$env` into n8n credentials or external secrets (Vault, AWS Secrets Manager), and turn `N8N_BLOCK_ENV_ACCESS_IN_NODE` back on.
  - Rotate the HMAC secrets, accepting two active keys during a rotation window.
- **Replay protection.** The ±5 min window is enough here. In production I'd also store recently seen signatures or nonces.
- **Scale.** Listing queries currently compute availability per tool (N+1). At real volume I'd denormalise `currentLoanId` and `nextBookedDate` on `tools`, paginate the lists (`usePaginatedQuery`), and add search.
- **Abuse.** Rate-limit mutations per user (`@convex-dev/rate-limiter`), add reporting for listings, and keep an admin moderation queue.
- **Time zones.** "Today" is UTC on purpose, so the server is the single source of truth. A real app would store each neighborhood's time zone and run reminders in local time.
- **Clerk ↔ Convex user sync.** Use a Clerk webhook (verified with Svix) to keep users in sync and handle deletions, instead of upserting on sign-in.
- **Data lifecycle.** Add a retention policy for loans, events and logs, data export and deletion (GDPR), and a staging environment with separate secrets.
- **n8n ops.** Use Postgres instead of SQLite, queue mode with workers, HTTPS behind a reverse proxy, basic-auth or SSO for the editor, execution-data pruning, and alerting from the error workflow to on-call (Slack or PagerDuty) in addition to the admin panel.
- **Observability.** Add structured logs and metrics for delivery latency and failure rate, plus alerts on `failed` deliveries.
- **E2E tests.** Add Playwright coverage of the main flows against a preview deployment, and CI running lint, typecheck, unit tests and a build.

---

AI coding tools were used to build this, as the brief allows. The design decisions above are explained so they can be discussed and defended.
