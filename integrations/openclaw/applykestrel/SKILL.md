---
name: applykestrel
description: Discover and inspect software and IT job opportunities through an authorized ApplyKestrel API.
metadata: { "openclaw": { "requires": { "bins": ["node"], "env": ["APPLYKESTREL_API_URL", "APPLYKESTREL_API_KEY"] } } }
---

# ApplyKestrel

Use `{baseDir}/scripts/client.mjs` for ApplyKestrel operations. It accepts only the commands and arguments below; do not construct arbitrary URLs or shell fragments.

- `node {baseDir}/scripts/client.mjs health`
- `node {baseDir}/scripts/client.mjs sources`
- `node {baseDir}/scripts/client.mjs list [page] [pageSize]`
- `node {baseDir}/scripts/client.mjs get <job-uuid>`
- `node {baseDir}/scripts/client.mjs discover [maxPages]`
- `node {baseDir}/scripts/client.mjs execution <execution-uuid>`

Ask for confirmation immediately before `discover`, because it starts external network activity. Listing and status operations are read-only. Report source-access blocks as-is; never try to bypass authentication, CAPTCHAs, robots rules, or anti-bot controls.

Matching, ranking, application preparation, and submission are not available in Milestone 1. Do not imply that an application was evaluated or submitted.
