# ApplyKestrel

ApplyKestrel is a modular NestJS job-discovery system. Milestone 1 discovers public IT/software vacancies from Ethiojobs, normalizes and deduplicates them, stores raw snapshots, and exposes a queue-backed HTTP API. Live access is disabled by default.

## Prerequisites

- Node.js 22 or newer
- pnpm 10
- Docker with Compose

If pnpm is not installed, invoke it once through npm: `npm exec --yes pnpm@10.18.3 -- install`.

## Local setup

1. Copy `.env.example` to `.env` and set a random `DISCOVERY_API_KEY` of at least 32 characters.
2. Start infrastructure: `docker compose up -d postgres redis`.
3. Install packages: `pnpm install`.
4. Generate Prisma: `pnpm db:generate`.
5. Apply migrations: `pnpm db:deploy`.
6. For live discovery fallback support, install Chromium once: `pnpm browser:install`.
7. Start `pnpm dev:api` and `pnpm dev:worker` in separate terminals.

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

Discovery returns HTTP 202. Poll the returned execution ID for `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, or `BLOCKED` status.

## Development

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm db:status
```

Set `TEST_DATABASE_URL` to a migrated disposable PostgreSQL database to enable the otherwise-skipped persistence integration suite.

The migration creates the complete candidate, job, matching, AI-usage, application, attempt, and execution data model. Matching and application behavior are intentionally deferred; no LLM is used in Milestone 1.

See [OpenClaw integration](docs/openclaw.md) for skill setup.

## Next milestone

Implement candidate profile encryption services, deterministic eligibility filters, provider-neutral LLM matching, cache keys based on profile/job/model/prompt versions, AI budget enforcement, ranked opportunities, and application preparation without submission.
