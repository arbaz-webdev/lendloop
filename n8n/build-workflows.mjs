// Assembles the n8n workflow exports in n8n/workflows/*.json from the Code-node
// scripts in n8n/code/*.js, so the logic is reviewable as plain JavaScript.
//
//   node n8n/build-workflows.mjs
//
// The exports contain NO secrets: every secret/URL is read at runtime from the
// n8n environment ($env.N8N_HMAC_SECRET, $env.CONVEX_HMAC_SECRET, $env.CONVEX_SITE_URL).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const code = (name) => readFileSync(join(here, "code", `${name}.js`), "utf8");

// Fixed IDs so `n8n import:workflow` keeps the errorWorkflow links intact.
const IDS = {
  error: "lendloopErrorWf1",
  notify: "lendloopNotifyW1",
  overdue: "lendloopOverdue1",
};

const settings = (withErrorWorkflow = true) => ({
  executionOrder: "v1",
  saveManualExecutions: true,
  saveDataErrorExecution: "all",
  saveDataSuccessExecution: "all",
  ...(withErrorWorkflow ? { errorWorkflow: IDS.error } : {}),
});

function codeNode(id, name, file, position, { perItem = false, retry = false } = {}) {
  return {
    id,
    name,
    type: "n8n-nodes-base.code",
    typeVersion: 2,
    position,
    parameters: {
      ...(perItem ? { mode: "runOnceForEachItem" } : {}),
      jsCode: code(file),
    },
    ...(retry ? { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 } : {}),
  };
}

/** Signed POST to a Convex HTTP endpoint; body/headers come from the previous Code node. */
function convexPost(id, name, path, position, { fullResponse = false, onError } = {}) {
  return {
    id,
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    parameters: {
      method: "POST",
      url: `={{ $env.CONVEX_SITE_URL }}${path}`,
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: "X-LendLoop-Timestamp", value: "={{ $json.timestamp }}" },
          { name: "X-LendLoop-Signature", value: "={{ $json.signature }}" },
        ],
      },
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: "={{ $json.rawBody }}",
      options: {
        timeout: 10000,
        ...(fullResponse
          ? { response: { response: { fullResponse: true, responseFormat: "text" } } }
          : {}),
      },
    },
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    ...(onError ? { onError } : {}),
  };
}

const link = (...names) => ({ main: [names.map((node) => ({ node, type: "main", index: 0 }))] });

// ─── Workflow 1: request notifications (Convex -> n8n webhook) ───────────────
const notify = {
  id: IDS.notify,
  name: "LendLoop – Loan event notifications",
  nodes: [
    {
      id: "6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0001",
      name: "Loan event from Convex",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
      webhookId: "6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a00aa",
      parameters: {
        httpMethod: "POST",
        path: "lendloop-loan-events",
        responseMode: "responseNode",
        options: { rawBody: true },
      },
    },
    codeNode("6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0002", "Verify HMAC signature", "verify-inbound", [220, 0]),
    {
      id: "6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0003",
      name: "Signature valid?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.2,
      position: [440, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
          conditions: [
            {
              id: "0b6c5d0e-55d4-4c43-a1b6-8d7f2f1e0001",
              leftValue: "={{ $json.valid }}",
              rightValue: true,
              operator: { type: "boolean", operation: "true", singleValue: true },
            },
          ],
          combinator: "and",
        },
        options: {},
      },
    },
    codeNode("6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0004", "Compose message", "compose-message", [660, -100], { perItem: true }),
    codeNode("6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0005", "Send notification (mock email)", "send-notification", [880, -100], {
      perItem: true,
      retry: true,
    }),
    {
      id: "6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0006",
      name: "Respond 200",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1.1,
      position: [1100, -100],
      parameters: {
        respondWith: "json",
        responseBody: "={{ JSON.stringify({ received: true, eventId: $json.eventId, status: $json.status }) }}",
        options: { responseCode: 200 },
      },
    },
    {
      id: "6f0c2d7e-1a01-4b8e-9b51-0d7c1f6a0007",
      name: "Respond 401",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1.1,
      position: [660, 120],
      parameters: {
        respondWith: "json",
        responseBody: '={{ JSON.stringify({ error: "invalid signature" }) }}',
        options: { responseCode: 401 },
      },
    },
  ],
  connections: {
    "Loan event from Convex": link("Verify HMAC signature"),
    "Verify HMAC signature": link("Signature valid?"),
    "Signature valid?": {
      main: [
        [{ node: "Compose message", type: "main", index: 0 }],
        [{ node: "Respond 401", type: "main", index: 0 }],
      ],
    },
    "Compose message": link("Send notification (mock email)"),
    "Send notification (mock email)": link("Respond 200"),
  },
  settings: settings(),
  active: false,
  pinData: {},
  tags: [],
};

// ─── Workflow 2: daily overdue reminders (n8n -> Convex) ─────────────────────
const overdue = {
  id: IDS.overdue,
  name: "LendLoop – Daily overdue reminders",
  nodes: [
    {
      id: "7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0001",
      name: "Every day at 09:00",
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.2,
      position: [0, 0],
      parameters: { rule: { interval: [{ field: "days", triggerAtHour: 9 }] } },
    },
    {
      id: "7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0002",
      name: "Run now (testing)",
      type: "n8n-nodes-base.manualTrigger",
      typeVersion: 1,
      position: [0, 200],
      parameters: {},
    },
    codeNode("7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0003", "Sign fetch request", "sign-fetch", [220, 100]),
    convexPost("7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0004", "Fetch overdue loans (Convex)", "/n8n/overdue-loans", [440, 100], {
      fullResponse: true,
    }),
    codeNode("7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0005", "Verify response & split loans", "verify-and-split", [660, 100]),
    codeNode("7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0006", "Send reminder (mock email)", "send-reminder", [880, 100], {
      perItem: true,
    }),
    codeNode("7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0007", "Sign write-back", "sign-writeback", [1100, 100], { perItem: true }),
    convexPost("7a1d3e8f-2b02-4c9f-8c62-1e8d2a7b0008", "Write reminder status (Convex)", "/n8n/reminder-status", [1320, 100]),
  ],
  connections: {
    "Every day at 09:00": link("Sign fetch request"),
    "Run now (testing)": link("Sign fetch request"),
    "Sign fetch request": link("Fetch overdue loans (Convex)"),
    "Fetch overdue loans (Convex)": link("Verify response & split loans"),
    "Verify response & split loans": link("Send reminder (mock email)"),
    "Send reminder (mock email)": link("Sign write-back"),
    "Sign write-back": link("Write reminder status (Convex)"),
  },
  settings: settings(),
  active: false,
  pinData: {},
  tags: [],
};

// ─── Error workflow: make failures visible ───────────────────────────────────
const errorWf = {
  id: IDS.error,
  name: "LendLoop – Error handler",
  nodes: [
    {
      id: "8b2e4f90-3c03-4da0-9d73-2f9e3b8c0001",
      name: "On workflow error",
      type: "n8n-nodes-base.errorTrigger",
      typeVersion: 1,
      position: [0, 0],
      parameters: {},
    },
    codeNode("8b2e4f90-3c03-4da0-9d73-2f9e3b8c0002", "Format & sign error report", "format-error", [220, 0]),
    // continueRegularOutput: if Convex is the thing that's down, don't loop on errors —
    // the failed execution is still kept (and logged) in n8n's Executions list.
    convexPost("8b2e4f90-3c03-4da0-9d73-2f9e3b8c0003", "Report to LendLoop admin panel", "/n8n/workflow-error", [440, 0], {
      onError: "continueRegularOutput",
    }),
  ],
  connections: {
    "On workflow error": link("Format & sign error report"),
    "Format & sign error report": link("Report to LendLoop admin panel"),
  },
  settings: settings(false),
  active: false,
  pinData: {},
  tags: [],
};

const out = (file, wf) => {
  writeFileSync(join(here, "workflows", file), JSON.stringify(wf, null, 2) + "\n");
  console.log(`wrote n8n/workflows/${file}`);
};
out("01-loan-event-notifications.json", notify);
out("02-daily-overdue-reminders.json", overdue);
out("99-error-handler.json", errorWf);
