# ApplyKestrel

ApplyKestrel is a modular NestJS job-discovery and deterministic filtering system. It discovers public IT/software vacancies from Ethiojobs, normalizes and deduplicates them, evaluates explicit candidate constraints without an LLM, and exposes eligible jobs through an OpenClaw Telegram outbox. Live source access is disabled by default.

## Prerequisites

- Node.js 22 or newer
- pnpm 10
- Docker with Compose

If pnpm is not installed, invoke it once through npm: `npm exec --yes pnpm@10.18.3 -- install`.

## Local setup

1. Copy `.env.example` to `.env`. Set `APP_API_KEY` and `DISCOVERY_API_KEY` to secrets of at least 32 characters.
2. Start infrastructure: `docker compose up -d postgres redis`.
3. Install packages: `pnpm install`.
4. Generate Prisma: `pnpm db:generate`.
5. Apply migrations: `pnpm db:deploy`.
6. For live discovery fallback support, install Chromium once: `pnpm browser:install`.
7. Start `pnpm dev:api` and `pnpm dev:worker` in separate terminals. OpenClaw launches `pnpm start:mcp` (or `node apps/mcp/dist/main.js`) as a local stdio MCP server.

Generate the optional AES-256 candidate PII key in PowerShell with:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

Put the result in `CANDIDATE_ENCRYPTION_KEY`. The API can manage non-PII profiles without it, but rejects personal-information writes and reads until it is configured.

Enable real source access only after reviewing Ethiojobs policy and configuring a contact-bearing user agent:

```env
ETHIOJOBS_LIVE_ENABLED=true
ETHIOJOBS_USER_AGENT=ApplyKestrel/0.1 (+you@example.com)
```

The adapter reads public pages only, observes `robots.txt`, runs sequentially with a configurable delay, and stops on authentication, CAPTCHA, or anti-bot challenges. Automated tests never require live access.

## API

Success responses use `{ "data": ..., "meta": ... }`; errors use `{ "error": { "code", "message", "details", "requestId" } }`.

```bash
curl http://localhost:3000/api/health
curl 'http://localhost:3000/api/jobs?page=1&pageSize=20'
curl http://localhost:3000/api/sources
curl -X POST http://localhost:3000/api/jobs/discover \
  -H 'Authorization: Bearer your-32-character-or-longer-secret' \
  -H 'Content-Type: application/json' \
  -d '{"source":"ethiojobs","maxPages":3}'
curl http://localhost:3000/api/executions/EXECUTION_UUID \
  -H 'Authorization: Bearer your-32-character-or-longer-secret'
```

Discovery and evaluation are queued. Poll the returned execution ID for `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, or `BLOCKED` status.

OpenClaw should normally launch a complete asynchronous cycle rather than calling discovery and matching separately:

```bash
curl -X POST http://localhost:3000/api/cycles \
  -H 'Authorization: Bearer your-32-character-or-longer-secret' \
  -H 'Content-Type: application/json' \
  -d '{"maxPages":3,"maxJobs":100}'

curl http://localhost:3000/api/cycles/CYCLE_UUID \
  -H 'Authorization: Bearer your-32-character-or-longer-secret'
```

One cycle discovers jobs first and, only after successful discovery, evaluates them deterministically for every active candidate. Cycle requests are idempotently coalesced within `CYCLE_DEDUP_WINDOW_SECONDS`.

Create a candidate and run deterministic evaluation:

```bash
curl -X POST http://localhost:3000/api/candidates \
  -H 'Authorization: Bearer your-32-character-or-longer-secret' \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Abiyu","preferredRoles":["Backend Engineer"],"preferredLocations":["Addis Ababa"],"remotePreference":"ANY","skills":[{"name":"TypeScript"},{"name":"PostgreSQL"}],"telegramTarget":"YOUR_TELEGRAM_TARGET"}'

curl -X POST http://localhost:3000/api/candidates/CANDIDATE_UUID/evaluations \
  -H 'Authorization: Bearer your-32-character-or-longer-secret' \
  -H 'Content-Type: application/json' \
  -d '{"maxJobs":100}'

curl 'http://localhost:3000/api/candidates/CANDIDATE_UUID/opportunities?outcome=ELIGIBLE&page=1&pageSize=20' \
  -H 'Authorization: Bearer your-32-character-or-longer-secret'
```

Unknown or ambiguous source fields pass the filter. Only explicit conflicts—such as exclusions, incompatible required location/work mode, insufficient stated experience, missing explicitly required skills, work authorization, salary, or inactive jobs—cause `SKIPPED`. A skipped or dismissed candidate/job pair is permanently excluded.

## Development

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm db:status
```

Set `TEST_DATABASE_URL` to a migrated disposable PostgreSQL database to enable the otherwise-skipped persistence integration suite.

The migrations create candidate, job, deterministic matching, exclusion, notification, application, attempt, and execution records. No LLM adapter or provider SDK exists in ApplyKestrel.

See [OpenClaw integration](docs/openclaw.md) for MCP registration, tool behavior, and Telegram delivery setup. ApplyKestrel contains no LLM adapter; OpenClaw owns any future semantic reasoning.

## Next milestone

Add reviewed application preparation strategies, CV selection, and cover-letter requests routed exclusively through OpenClaw. Automatic submission remains disabled.
