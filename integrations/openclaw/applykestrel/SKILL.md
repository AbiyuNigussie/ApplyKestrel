---
name: applykestrel
description: Run deterministic ApplyKestrel discovery and filtering, and deliver eligible jobs through Telegram.
---

# ApplyKestrel

Use only the tools from the configured `applykestrel` MCP server. ApplyKestrel performs discovery and all filtering deterministically. Do not use an LLM to rescore, reinterpret, or revive a skipped job.

MCP tools:

- `applykestrel__start_cycle` and `applykestrel__get_cycle_status`
- `applykestrel__list_jobs` and `applykestrel__get_job`
- `applykestrel__list_candidates`, `applykestrel__get_candidate`, and `applykestrel__get_candidate_personal_info`
- `applykestrel__create_candidate` and `applykestrel__update_candidate`
- `applykestrel__list_opportunities`
- `applykestrel__claim_notification`, `applykestrel__complete_notification`, and `applykestrel__fail_notification`
- `applykestrel__dismiss_job`

Personal information is sensitive. Retrieve it only when the user's requested task requires it, and do not repeat it in chat, logs, or unrelated tool calls. Never invent candidate qualifications, history, or personal data.

## Scheduled workflow

For an explicitly authorized schedule, call `start_cycle` once, poll `get_cycle_status` until terminal, and continue only when it is `SUCCEEDED`. Then repeatedly call `claim_notification` until its result is null. For every claimed item:

1. Send `data.message` to Telegram target `data.target` using the OpenClaw `message` tool.
2. Pass `data.buttons` unchanged as the inline Telegram buttons (`View job` and `Dismiss`).
3. On successful send, immediately call `complete_notification` with the notification ID, lease token, and returned Telegram message ID.
4. On failure, immediately call `fail_notification` with the same notification ID and lease token.

When a Telegram callback contains `dismiss <notification-uuid>`, call `dismiss_job`. Dismissal and deterministic skips are permanent for that candidate/job pair. Never revive a dismissed item. Never expose lease tokens in chat or logs.

Ask for confirmation before an unscheduled manual `start_cycle`, since it starts external network activity. A user-created recurring schedule is standing authorization for its scheduled runs. Never bypass authentication, CAPTCHAs, robots restrictions, or anti-bot controls.
