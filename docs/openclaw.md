# OpenClaw integration

ApplyKestrel integrates through a standard workspace skill and its authenticated HTTP API. Core discovery does not import OpenClaw code.

Copy or symlink `integrations/openclaw/applykestrel` into an OpenClaw workspace `skills/` directory, configure `APPLYKESTREL_API_URL` and `APPLYKESTREL_API_KEY`, then verify with `openclaw skills list`.

Milestone 1 supports health, sources, job listing/detail, discovery, and execution status. Future milestones reserve evaluation, ranked opportunities, application preparation, and application status operations; these are deliberately not advertised as working commands yet.
