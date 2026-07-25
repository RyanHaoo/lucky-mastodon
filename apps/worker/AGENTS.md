# Worker Application Guide

This guide applies to `apps/worker`. Read the repository-level [agent guide](../../AGENTS.md) first.

## Responsibility

The Worker owns long-running, non-HTTP product work. It supervises Mastodon
notifications, executes durable giveaway tasks, freezes candidate snapshots,
draws results, and coordinates Bot publications. Its HTTP server remains an
operational liveness interface only.

## Process Rules

- Run exactly one long-lived Node.js application process in the container.
- Use the Express server only for operational interfaces. `GET /health/live` reports process liveness on the internal Worker port and must not perform dependency or business-state checks.
- Handle `SIGTERM` and `SIGINT` by stopping intake, closing the HTTP server, releasing owned resources, and exiting cleanly within the container stop window.
- Target Node.js 24 and produce the deployable single-file CommonJS Worker
  bundle with tsup. The container starts `dist/index.cjs`; source modules remain
  TypeScript ESM.
- Do not add pages, browser code, user sessions, or OAuth flows. Those interfaces belong to the web application.
- Keep Worker-specific Mastodon streaming and recovery behavior in this app. Move only genuinely reusable contracts and adapters into shared packages.
- Do not hide domain decisions inside the health server, process bootstrap, or signal handlers.
- Route unsupported toot interactions through the reusable feedback task. Keep
  feedback idempotent and localized, and do not create giveaway records for an
  unsupported interaction.
- Every supported mention resolves one authoritative source connection before
  creating a link. Dynamically discovered origins complete guarded compatibility
  and registration first; the configured origin uses hoster-provided client
  credentials. Permanent failures send one content-free direct Bot response
  when delivery remains possible; recoverable instance outages retain durable
  work until service returns. Never log Mastodon payloads or secrets.
- Use pg-boss for all durable Worker execution. Queue schema installation and
  migration belong to the one-shot database migration command; runtime starts
  with schema migration disabled. Do not add an application-owned poller,
  claimant, lease heartbeat, generic attempt ceiling, or in-memory outage
  queue.
- Persist notification receipts before processing and resume REST catch-up from
  committed cursors. Scope recovery by instance connection and operation
  family so one unavailable origin cannot block healthy work.
- Retry only failures classified as recoverable for that operation. Definite
  reads resume from persisted progress. For Bot writes with uncertain
  acceptance, reconcile status history before sending again and never repeat a
  post after Mastodon's idempotency retention is no longer sufficient.
  Authentication, permission, validation, missing-resource, compatibility, and
  safety failures terminate immediately without outage retry.
- Favorite and boost pages, reply context, organizer blocks, health checks,
  exact target revalidation, renewal warnings, revocation, and cleanup use only
  the event's required connection and global organizer/target identities.
  Operator blocks apply to new setup and renewal, not existing-token freeze
  work.
- Candidate freezing advances through blocks and selected favorite, boost, and
  reply phases in canonical order with source-tagged durable progress. Union
  identities across sources, then exclude the organizer, event-bound Bot, and
  blocked accounts. Fail closed above 4,095 eligible accounts or on saturated
  reply context.
- Reply collection may project only status ID, parent ID, visibility, and author
  identity. Never persist, log, diagnose, or pass reply content beyond the
  transport parser. Honor bounded async refresh before committing the reply
  phase.
- Use `MASTODON_ORIGIN` for canonical status/account URLs and
  `MASTODON_API_ORIGIN` only as an optional configured-origin REST/WebSocket
  transport override. Other instance connections retain guarded HTTPS
  transport.
- The Worker requires `MASTODON_CLIENT_ID` and `MASTODON_CLIENT_SECRET` as well
  as the Bot access token so configured-origin event tokens can use the same
  validation, renewal, freeze, revocation, and cleanup contract.
- Before connection reconciliation, verify that the configured Bot token's
  OAuth application contains the base event scopes and exact callback URI.
  Reconcile configured policy changes on the existing connection ID; never
  replace it in a way that strands event or representation foreign keys.
  Dynamically registered applications include the resolution-only
  `read:search` capability.
- During supported mention ingestion, map the project-owned target-status DTO
  into one complete immutable source snapshot: upstream status content,
  content warning, and validated publication instant. Persist those values with
  the target post in the same ingestion path; do not defer a live target-post
  refetch to the web request. Stored status content remains untrusted HTML and
  is normalized or sanitized by its web consumer.
- Reject an invalid Mastodon publication timestamp before persistence. Preserve
  an empty content warning as an empty snapshot rather than substituting body or
  media content, and never add media descriptions or attachments to the source
  snapshot.
- The Worker does not own model configuration, prompts, requests, attempt
  reservation, or form-draft merge behavior. No `LLM_*` environment value may
  be wired into the Worker; bounded organizer-requested assistance belongs to
  web.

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
The normal Worker entry point uses the code-pinned, verified drand Quicknet
boundary. `node dist/index.cjs --check-public-randomness` performs a bounded
one-shot Quicknet verification without starting application services.
`node dist/index.cjs --check-configured-mastodon` similarly verifies only the
configured OAuth application's callback and base event scopes; staging
deployment runs both checks before installing candidate configuration.
`--use-system-test-randomness` is reserved for the Compose system-test overlay
and selects its fixed local fake; production runtime configuration must not
expose a randomness origin or verification switch.
The local `npm run db:migrate` command requires `DATABASE_URL` and
`DATABASE_MIGRATIONS_PATH`; the container image sets the migration path to
`/app/migrations`.
Process liveness, signal handling, graceful shutdown, and restart remain owned
by the repository-level Compose system workflow.
