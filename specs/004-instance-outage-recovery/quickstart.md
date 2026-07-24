# Quickstart: Instance Availability Recovery

This guide is the implementation and verification entry point after
`/speckit-tasks`. It does not authorize a live deployment or live Mastodon
call.

## Configuration

Add to local `.env` when overriding defaults:

```dotenv
CREATION_LINK_VALIDITY_SECONDS=172800
FREEZE_RECOVERY_WINDOW_SECONDS=86400
```

Both values are positive integer seconds. Omission uses 48 hours and 24 hours
respectively. Invalid non-empty values fail startup.

## Dependency and Migration Check

Expected new runtime libraries:

```text
pg-boss ^12.26.2
cockatiel ^4.0.0
ws ^8.21.1
```

`pg-boss` must use the existing PostgreSQL database. Do not add Redis, a hosted
queue, or a second Worker. The Worker uses `ws` for the notification stream so
socket closure is observable by the recovery supervisor; Masto remains the
shared REST client.

Before starting updated application containers:

```powershell
npm install
npm run db:migrate
npm run db:migrations:check
```

The migration must:

1. apply application schema changes;
2. install/upgrade the `pgboss` schema;
3. declare the primary/dead-letter queues;
4. migrate every runnable legacy task and record its pg-boss job ID;
5. fail if any runnable legacy task remains unmigrated; and
6. report only content-free counts and schema versions.

Do not drop the legacy task table during the rollback window. Updated runtime
must not write, claim, retry, or execute it.

## Focused Development Loop

```powershell
npm run typecheck
npm test
npm run test:integration
npm run precommit
```

Use fake clocks for duration/backoff tests. Use PostgreSQL integration tests for
job transaction and race behavior; do not mock pg-boss SQL semantics as the
only proof.

## Required Focused Scenarios

### Bot ingress

- stream disconnect followed by several mentions and REST catch-up;
- notification duplicated across catch-up and buffered stream;
- crash after receipt commit and before processing;
- catch-up failure after one committed page;
- first-start baseline does not reply to unbounded history.

### Bot publication

- maintenance, timeout, reset, 429/`Retry-After`, and 5xx for each publication
  category;
- accepted POST with lost response, reconciled without duplicate;
- ambiguity lasting beyond Mastodon's one-hour idempotency retention;
- permanent first-response rejection with operator-only outcome;
- permanent existing-event rejection shown on public page;
- creation-link expiry starts from accepted/reconciled status `created_at`.

### Interactive creation

- organizer unavailable before authorization;
- browser cannot reach organizer but Lucky page remains available;
- Lucky-to-organizer timeout/reset/rate limit during submit;
- valid grant retained for retry;
- expired grant triggers reauthorization and restores every raw value;
- restored now-invalid value remains visible with field error;
- committed event response loss returns existing event on retry;
- delivered link expiry is not extended.

### Freeze

- failure before first candidate page and during pagination;
- recover before default boundary;
- recover at/after default boundary;
- one non-default configured boundary;
- same-origin and different-origin organizer;
- one origin unavailable while another completes;
- 429 with `Retry-After` before and beyond the boundary;
- no public partial candidates and no duplicate result.

## Isolated System Verification

Validate Compose wiring first:

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet
```

Then run:

```powershell
npm run test:system
```

The external fake must independently control:

- streaming connection and disconnect;
- REST notification pages/cursors;
- per-origin and per-operation availability;
- timeout before send versus ambiguous timeout/reset after acceptance;
- rate limit and `Retry-After`;
- permanent status classes;
- Bot status-history reconciliation results.

System assertions use production web/Worker images and real PostgreSQL. They
must prove queue migration, restart recovery, graceful shutdown, exactly-once
accepted posts, localized page behavior, and secret/content-safe diagnostics.

## Full Gate

```powershell
npm run test:all
```

Before completing implementation, also verify:

- no runtime imports or calls remain for the handwritten durable executor;
- no new `durable_tasks` rows are created;
- no generic three-attempt failure turns outage into permanent failure;
- permanent Mastodon outcomes never enter retry/deferral;
- pg-boss runtime starts with migrations disabled;
- job payload/log scans contain no protected or user content;
- `doc/init/spec.md`, `doc/init/tech.md`, `doc/testing.md`,
  `doc/operations/compose.md`, `.env.example`, Compose files, localization
  catalogs, and affected `AGENTS.md` files match implemented behavior.
