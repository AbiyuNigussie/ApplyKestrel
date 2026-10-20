# OpenClaw integration

ApplyKestrel performs discovery, persistence, deduplication, and candidate filtering without an LLM. OpenClaw only schedules the workflow and delivers already-prepared notifications through its configured Telegram channel. ApplyKestrel does not require an OpenAI key or a Telegram bot token.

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

The notification claim endpoint returns the target, message, job URL, and a dismiss callback. OpenClaw sends it with `View job` and `Dismiss` inline buttons, then acknowledges the lease. A delivery is attempted at most three times by default. A successful notification is never enqueued twice.

## Thirty-minute automation

Create an isolated OpenClaw cron job that runs every 30 minutes and instructs the agent to:

1. Call `applykestrel__start_cycle` once and poll `applykestrel__get_cycle_status` until it reaches a terminal state.
2. On success, drain `applykestrel__claim_notification` until it returns null.
3. Deliver each claimed item exactly as required by the skill and acknowledge it.

Use `openclaw cron --help` for the exact flags supported by the installed OpenClaw version. A typical current CLI invocation is:

```bash
openclaw cron add --name "ApplyKestrel" --every 30m --session isolated --message "Use the ApplyKestrel MCP tools and skill. Start one cycle, wait for success, then deliver every pending Telegram notification exactly as documented."
```

OpenClaw must not semantically rescore jobs. A deterministic skip or Telegram dismissal creates a permanent candidate/job exclusion and is not revisited after profile or job edits.

Official references: [custom skills](https://docs.openclaw.ai/tools/skills), [Telegram messaging](https://docs.openclaw.ai/channels/telegram/messaging), and [cron](https://docs.openclaw.ai/cli/cron).
