# Worker Application Guide

This guide applies to `apps/worker`. Read the repository-level [agent guide](../../AGENTS.md) first.

## Responsibility

The Worker owns long-running, non-HTTP product work. Future Mastodon streaming, recovery, durable task execution, scheduling, and publication coordination belong here. The current implementation is intentionally a no-op process with an operational health server.

## Process Rules

- Run exactly one long-lived Node.js application process in the container.
- Use the Express server only for operational interfaces. `GET /health/live` reports process liveness on the internal Worker port and must not perform dependency or business-state checks.
- Handle `SIGTERM` and `SIGINT` by stopping intake, closing the HTTP server, releasing owned resources, and exiting cleanly within the container stop window.
- Target Node.js 24 ESM and produce the deployable Worker bundle with tsup.
- Do not add pages, browser code, user sessions, or OAuth flows. Those interfaces belong to the web application.
- Keep Worker-specific Mastodon streaming and recovery behavior in this app. Move only genuinely reusable contracts and adapters into shared packages.
- Do not hide domain decisions inside the health server, process bootstrap, or signal handlers.

## Commands

Run from the repository root:

```powershell
npm run dev:worker
npm run typecheck --workspace @lucky-mastodon/worker
npm run build --workspace @lucky-mastodon/worker
npm run start --workspace @lucky-mastodon/worker
npm run db:migrate
npm test
```

The Worker image also contains the one-shot database migration entry point.
Production Compose runs it through the `migrate` service after PostgreSQL is
healthy and before starting the long-lived application processes.
The local `npm run db:migrate` command requires `DATABASE_URL` and
`DATABASE_MIGRATIONS_PATH`; the container image sets the migration path to
`/app/migrations`.
Process liveness, signal handling, graceful shutdown, and restart remain owned
by the repository-level Compose system workflow.
