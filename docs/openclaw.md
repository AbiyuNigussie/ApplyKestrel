# OpenClaw integration

ApplyKestrel performs discovery, persistence, deduplication, candidate filtering, evidence validation, document rendering, approval policy, idempotency, and lifecycle tracking without an LLM. OpenClaw owns Telegram, semantic document tailoring, Gmail execution, and browser form execution. ApplyKestrel does not require an OpenAI key, Gmail credential, or Telegram bot token.

## Build and register the MCP server

Build the workspace, then register the local stdio server with OpenClaw. The MCP process needs these variables in its environment:

```env
APPLYKESTREL_API_URL=http://localhost:3000
APPLYKESTREL_API_KEY=the-same-value-as-app-api-key
APPLYKESTREL_MCP_TIMEOUT_MS=30000
```

From the repository root, the server can be tested with `pnpm dev:mcp` or run from the compiled output with `pnpm start:mcp`. Register that command using the MCP configuration supported by your installed OpenClaw version. A representative registration is:

```bash
openclaw mcp add applykestrel --command node --arg apps/mcp/dist/main.js --cwd C:/Users/abiyu/Documents/git/applykestrel --env APPLYKESTREL_API_URL=http://localhost:3000 --env APPLYKESTREL_API_KEY=YOUR_32_CHARACTER_SECRET
openclaw mcp doctor applykestrel --probe
```

The shown command is supported by OpenClaw 2026.9.9. Keep the API key out of the skill text and shell history where possible; `openclaw mcp set` can also load a prepared JSON configuration. Check `openclaw mcp add --help` if your installed version differs. Copy or symlink `integrations/openclaw/applykestrel` into an OpenClaw workspace `skills/` directory and verify it with `openclaw skills list`.

The MCP server is a narrow adapter over the authenticated REST API. It has no database, Redis, source-scraping, Telegram, or LLM credentials. Its stdio protocol reserves stdout for JSON-RPC; diagnostics go to stderr.

## Telegram target

Set `telegramTarget` on a candidate, or set `OPENCLAW_TELEGRAM_TARGET` as the shared fallback. The value must be a target accepted by your configured OpenClaw Telegram channel. Per-candidate targets take precedence.

The notification claim endpoint returns the target, message, job URL, and approval/dismissal callbacks. OpenClaw passes those buttons through unchanged and acknowledges the delivery lease. Approval creates a durable preparation lease. OpenClaw generates a structured, evidence-linked CV and cover letter, and ApplyKestrel rejects altered identities, unknown evidence, and unsupported numeric claims before rendering Markdown artifacts.

When preparation completes, ApplyKestrel creates a second durable notification. OpenClaw claims it, retrieves both artifacts, sends them with review buttons, and acknowledges delivery. This outbox lets delivery recover after either process restarts.

## Event-driven webhook wake-up

Enable OpenClaw Gateway HTTP hooks with a dedicated secret. Do not reuse the Gateway authentication token:

```json5
{
  hooks: {
    enabled: true,
    token: "A_DEDICATED_LONG_RANDOM_HOOK_TOKEN",
    path: "/hooks",
    allowedAgentIds: ["applykestrel"],
    allowRequestSessionKey: false
  }
}
```

Configure the same hook in ApplyKestrel:

```env
OPENCLAW_WEBHOOK_URL=http://127.0.0.1:18789/hooks/agent
OPENCLAW_WEBHOOK_TOKEN=A_DEDICATED_LONG_RANDOM_HOOK_TOKEN
OPENCLAW_WEBHOOK_AGENT_ID=applykestrel
```

On Windows, the repository can generate one shared secret, update `.env`, configure the allowlisted `applykestrel` agent, and restart the Gateway for you:

```powershell
pnpm setup:openclaw-webhook -- -AgentId applykestrel
```

Restart the OpenClaw Gateway and the ApplyKestrel API and worker after changing these values. The worker sends authenticated, idempotent `/hooks/agent` requests for lifecycle events:

- `cycle.completed`: inspect the terminal cycle and drain job notifications.
- `preparation.requested`: claim and generate an approved application package.
- `application.prepared`: drain prepared-package notifications to Telegram.
- `submission.requested`: prepare Gmail or browser form data without the final action.
- `submission.awaiting_confirmation`: deliver the exact preview and final confirmation buttons.
- `submission.confirmed`: execute only the confirmed Gmail send or browser submission.
- `submission.completed`: deliver the durable submission result.

Webhook messages contain only event and aggregate identifiers. Candidate details and generated documents remain behind authenticated MCP tools. Deliveries are stored in PostgreSQL before they are queued, retried with exponential backoff, and reconciled every 30 seconds after restarts. A webhook only wakes OpenClaw; MCP lease and acknowledgement operations remain the source of truth.

Operators can inspect delivery state with `GET /api/webhooks?status=FAILED` and retry a repaired delivery with `POST /api/webhooks/<delivery-id>/retry`. Both routes require the ApplyKestrel bearer API key.

Test the Gateway independently before enabling ApplyKestrel delivery:

```bash
curl -X POST http://127.0.0.1:18789/hooks/agent \
  -H 'Authorization: Bearer A_DEDICATED_LONG_RANDOM_HOOK_TOKEN' \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: applykestrel-test-1' \
  -d '{"message":"Use the ApplyKestrel skill and report whether claim_notification has pending work.","name":"ApplyKestrel test","agentId":"applykestrel","sessionMode":"isolated","deliver":false}'
```

## Scheduled cycle initiation

If OpenClaw should initiate discovery, create a schedule that only starts a cycle. It does not need to wait or poll; the completion webhook launches a new isolated turn:

1. Call `applykestrel__start_cycle` once.
2. Report the accepted cycle identifier and end the scheduled turn.
3. Let the webhook-triggered turn inspect completion and drain notifications.

Use `openclaw cron --help` for the exact flags supported by the installed OpenClaw version. A typical current CLI invocation is:

```bash
openclaw cron add --name "ApplyKestrel" --every 30m --session isolated --message "Use the ApplyKestrel skill. Start one cycle and end this turn after it is accepted; the completion webhook will handle the result."
```

OpenClaw must not semantically rescore jobs. A deterministic skip or Telegram dismissal creates a permanent candidate/job exclusion and is not revisited after profile or job edits. Approval permits document preparation only; automatic submission remains disabled.

## Submission agent configuration

Use a dedicated OpenClaw agent named `applykestrel`, a persistent managed browser profile with the same name, and the Gmail plugin `@manuelfedele/openclaw-gmail-plugin`. The verified local setup uses plugin version `0.4.0`. Configure it for the candidate's Gmail account with explicit send confirmation enabled. Expose only `gmail_message_send` and `gmail_messages_search` to this agent; do not expose general mailbox mutation tools.

Install and inspect the Gmail plugin:

```powershell
openclaw plugins install clawhub:@manuelfedele/openclaw-gmail-plugin
openclaw plugins inspect gmail --runtime --json
openclaw browser create-profile --name applykestrel --color "#3B82F6"
```

Configure the plugin with the full Gmail `username`, a dedicated Gmail `appPassword`, and `requireExplicitSendConfirmation: true`. Keep the password in OpenClaw secret configuration rather than this repository. The plugin exposes `gmail_message_send` and `gmail_messages_search`; allow only those two Gmail tools for the submission agent. Search only Sent Mail with ApplyKestrel's unique submission key to prevent duplicate sends after a crash. Confirm the runtime inspection lists these tools and reports no diagnostics before enabling the submission workflow.

A representative restricted agent entry is:

```json5
{
  agents: {
    entries: {
      applykestrel: {
        workspace: "~/.openclaw/workspace-applykestrel",
        tools: {
          profile: "minimal",
          alsoAllow: ["message", "browser", "gmail_message_send", "gmail_messages_search", "applykestrel__*"],
          deny: ["group:fs", "group:runtime", "gateway", "cron", "nodes", "sessions_spawn", "sessions_send"]
        }
      }
    }
  },
  tools: { agentToAgent: { enabled: false } },
  browser: { defaultProfile: "applykestrel" }
}
```

Copy the repository skill directory into `~/.openclaw/workspace-applykestrel/skills/applykestrel`, register the existing ApplyKestrel stdio MCP server for that agent, and bind only the intended Telegram peer to it. Validate the final effective tool list with `openclaw plugins inspect`, `openclaw skills list`, and an agent test turn before enabling submission webhooks.

The agent tool allowlist should contain only the ApplyKestrel MCP tools, `message`, `browser`, `gmail_message_send`, and `gmail_messages_search`. Deny runtime/shell, filesystem mutation, gateway administration, cron, nodes, session spawning, and cross-agent history. Bind only the intended Telegram chat to this agent and set `OPENCLAW_WEBHOOK_AGENT_ID=applykestrel`.

Application acceptance starts reversible submission preparation. OpenClaw may compose Gmail and fill forms, but a separate `confirm-submission <attempt-id>` Telegram callback is required before it calls Gmail with `confirm: true` or clicks the final form submit control. CAPTCHA, login changes, ambiguous required answers, and uncertain post-submit outcomes always stop in review.

Official references: [inbound webhooks](https://docs.openclaw.ai/automation/cron-jobs/webhooks), [hook configuration](https://docs.openclaw.ai/gateway/config-hooks), [custom skills](https://docs.openclaw.ai/tools/skills), and [Telegram messaging](https://docs.openclaw.ai/channels/telegram/messaging).
