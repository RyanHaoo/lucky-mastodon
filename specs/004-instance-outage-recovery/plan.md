# Implementation Plan: Instance Availability Recovery

**Branch**: `004-instance-outage-recovery` (feature identifier; planning does
not create or switch Git branches) | **Date**: 2026-07-24 | **Spec**:
[spec.md](spec.md)

## Summary

Make every mention already received by the Worker and every resulting Bot
publication survive recoverable Bot-host or organizer-instance interruption.
The Worker will durably capture each received mention, close streaming gaps
through cursor-based notification catch-up, and execute scheduled work through
`pg-boss` rather than the handwritten durable-task executor. Request-level
timeouts and safe bounded retries use Cockatiel; outage deferral remains a
separate, durable product state and never becomes a finite retry counter.

Bot publications retain one logical publication record and idempotency key.
Ambiguous write outcomes are reconciled against the Bot account before another
POST. Creation-link validity begins from the accepted Mastodon status time.
Organizer-dependent Worker work is isolated by connection and operation family,
and candidate freezing receives its configured recovery boundary. Interactive
web actions preserve the organizer's draft and distinguish temporary
unavailability from invalid authorization.

Mature open-source libraries are the default for general queueing, retry,
backoff, timeout, cancellation, and graceful-shutdown mechanics. Project-owned
code is limited to Lucky Mastodon's protocol reconciliation, identity,
availability, expiry, user-state, and event-transition rules.

## Technical Context

**Language/Version**: TypeScript on Node.js 24; Next.js 16 App Router and React
19 for web; one long-running Worker.

**Primary Dependencies**: Existing Masto.js 7.12, Drizzle ORM 0.45,
`node-postgres` 8.22, and guarded Fetch adapters; add `pg-boss` 12.26 for
PostgreSQL-native durable jobs and Cockatiel 4.0 for request-level resilience.

**Storage**: PostgreSQL remains the only required state service. Application
tables own user-visible and domain state; the library-managed `pgboss` schema
owns job execution state.

**Testing**: Vitest unit/component tests, PostgreSQL Testcontainers integration
tests, typed external Mastodon fakes, production-container Playwright system
tests, Compose lifecycle assertions, and existing 80% aggregate coverage gate.

**Target Platform**: Self-hosted Linux containers under Docker Compose with
PostgreSQL 13 or later; project runtime remains Node.js 24.

**Project Type**: npm-workspaces web application plus exactly one long-running
Worker and shared domain, database, i18n, and Mastodon packages.

**Performance Goals**: Persist a received stream or catch-up notification before
acknowledging it to the ingestion loop; resume controlled recoverable work and
accept pending Bot publications within five minutes of instance recovery; keep
healthy origins and operation families runnable while another is unavailable.

**Constraints**: No Redis, hosted queue, proprietary control plane, second
Worker process, live-service automated tests, raw provider errors in user
output, duplicate Bot posts/events/results, public partial candidate snapshots,
or automatic retries of permanent failures. Mastodon status idempotency is
server-retained for only a bounded period, so client reconciliation is required
after ambiguous outcomes.

**Scale/Scope**: One community deployment, one Bot account, one Worker, current
public/unlisted favorite-only giveaway lifecycle, private/direct unsupported
feedback, all existing publication categories, and organizer connections across
supported Mastodon instances.

## Constitution Check

### Pre-research gate

- **Community self-hosting — PASS**: `pg-boss` and Cockatiel are MIT-licensed
  open-source libraries; PostgreSQL remains the only required state service.
- **Fediverse transparency and privacy — PASS**: the boundary remains accepted
  Bot-host publication, federation is not overclaimed, queue payloads contain
  internal IDs only, and all new visible states are localized.
- **Automated verification — PASS**: transport and outage behavior is covered
  by typed fakes and isolated PostgreSQL/Compose tests, never live Mastodon.
- **Architecture boundaries — PASS**: Worker owns streaming, catch-up,
  recovery, durable jobs, and publication; web owns browser-driven retry and
  draft restoration; PostgreSQL owns transactional state.
- **Contributor and agent maintainability — PASS**: the plan includes package,
  migration, configuration, diagnostics, operations, localization, and
  verification updates.

### Post-design gate

- **Community self-hosting — PASS**: the selected queue runs in the existing
  PostgreSQL database and adds no deployment service.
- **Fediverse transparency and privacy — PASS**: data-model and contracts keep
  provider detail private, preserve organizer binding, and expose only stable
  localized progress.
- **Automated verification — PASS**: each implementation gate names its lowest
  sufficient unit, integration, component, or system proof.
- **Architecture boundaries — PASS**: application domain records remain the
  source of truth; library job state is not exposed as product state.
- **Contributor and agent maintainability — PASS**: queue schema lifecycle,
  drift checks, recovery diagnostics, environment defaults, and failure
  procedures are explicitly documented.

No constitution exception is required.

## Architecture and Data Flow

### Durable job foundation

`pg-boss` replaces `durable_tasks`, the lease repository methods, and the
handwritten polling executor. `packages/db` owns a narrow job adapter that:

- creates jobs inside existing Drizzle transactions with `fromDrizzle`;
- uses internal-ID-only payloads and deterministic singleton keys;
- configures queue retry, expiration, heartbeat, retention, dead-letter, and
  notification policies centrally;
- leaves event, mention, publication, and recovery tables authoritative; and
- exposes queue statistics and stable dead-letter diagnostics without raw
  payload logging.

The one-shot migration command applies Drizzle migrations, starts `pg-boss`
solely to install or upgrade its schema under its advisory lock, creates or
updates declared queues, verifies schema version/drift, and stops it. Web and
Worker runtime instances use `migrate: false`. The Worker alone registers
handlers and supervises jobs. Web starts a producer-only instance with
`migrate`, `supervise`, and `schedule` disabled.

For an existing database, the maintenance migration copies every runnable
legacy `durable_tasks` row into pg-boss through the Drizzle transaction adapter
and records its new job ID before cutover. Claimed rows are treated as runnable
because application containers are stopped during migration. Worker startup
refuses an incomplete bridge. The legacy table remains read-only for one
rollback window and has no runtime producer, claimer, or executor; physical
removal is a later schema-cleanup migration.

Expected handler failures do not use the queue retry counter as product state:

- permanent domain failures are recorded and the job completes;
- recoverable instance failures are recorded as deferred domain work and a
  replacement/probe job is scheduled transactionally;
- ambiguous Bot writes enter reconciliation before any replacement POST; and
- only unexpected handler crashes or transient PostgreSQL execution failures
  use bounded library retries and the dead-letter queue.

### Bot notification continuity

The Bot adapter retains Masto.js for REST and streaming. A durable checkpoint
records the last committed notification ID. Every connection session:

1. establishes and buffers the notification stream;
2. pages REST notifications newer than the durable checkpoint using `min_id`;
3. commits catch-up notifications oldest-first through the same ingestion
   transaction as stream notifications;
4. flushes buffered stream events through that transaction; and
5. continues live consumption until disconnection.

The ingestion transaction normalizes the Bot-observed account and target,
upserts one inbound notification, advances the checkpoint only after that
notification is durable, and enqueues one mention-processing job. Unique
notification and identity constraints make stream/catch-up overlap harmless.
The processing job loads the stored snapshot; it does not depend on the
notification still being fetchable from the Bot host.

On a first deployment with no checkpoint, the established stream is buffered
while the newest existing notification becomes the non-processing baseline.
Only buffered/newer notifications enter the guarantee, preventing an
unbounded historical reply storm. Existing deployments seed from the newest
stored inbound notification.

### Request retry versus outage deferral

All Mastodon adapters return one shared stable classification:

```text
success
recoverable_definite
recoverable_ambiguous
permanent
```

Cockatiel supplies timeout, cancellation, exponential backoff with jitter, and
bounded request attempts. The policy retries only classified safe operations:
idempotent reads, or writes carrying a stable server idempotency key. It
respects `Retry-After`; a delay beyond the in-process budget is handed directly
to durable deferral. Authorization, permission, validation, missing-resource,
identity, safety, blocked-origin, and compatibility failures bypass retry.

After the request budget, a recoverable Worker failure is not failed because an
attempt counter reached a limit. The Worker records a recovery gate keyed by
instance connection and operation family, then schedules probes with jittered
backoff capped below the five-minute recovery objective. Related jobs defer
behind that gate; unrelated origins and operation families continue. Web
interactive requests do not queue browser work: they preserve context and
return localized retry guidance.

### Bot publication reconciliation

`bot_publications` remains the outbox and exactly-once business anchor.
Each logical post keeps one message key, recipient/reply binding, visibility,
rendered-content fingerprint, publication ID, and Mastodon idempotency key.

On a definite success, Worker stores the returned status identity and accepted
timestamp. On a timeout/reset after bytes may have been sent, Worker first
lists the Bot's own recent statuses from the first-attempt boundary and matches
the exact reply target, visibility, normalized rendered content, and
publication-specific link/message fingerprint. A match is recorded as success;
only a definitive absence permits another POST with the original idempotency
key. Reconciliation is required even after Mastodon's server-side idempotency
retention window has elapsed.

For a creation-link publication, the accepted status `created_at` becomes
`deliveredAt`; the current configured validity seconds are captured and
`expiresAt` is set atomically. Reconciled acceptance uses the original matched
status time rather than the later recovery time.

### Organizer interaction and freeze recovery

Web keeps a creation-link-bound confirmation draft containing the exact raw
field values and schema version. A recoverable confirmation failure retains
the valid pending grant and draft. A genuinely expired authorization retains
the draft, restarts OAuth from the same valid creation link, and restores every
value after callback. Success or link expiry removes the draft.

Worker organizer reads use a separate recovery gate per instance connection
and operation family. The first recoverable freeze failure captures
`freezeBlockedAt`, the configured recovery-window seconds, and
`freezeRecoveryExpiresAt`. The event becomes `freeze_delayed`; existing
internal observations remain non-public and the same unique snapshot resumes.
Recovery before the boundary completes it once. Reaching the boundary
atomically fails the snapshot/event, produces no winner, and enqueues the
localized failure publication. Later recovery cannot reopen the event.

## Project Structure

### Documentation for this feature

```text
specs/004-instance-outage-recovery/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── configuration.md
│   ├── recovery.md
│   ├── web.md
│   └── worker.md
└── checklists/
    └── requirements.md
```

### Source areas

```text
apps/worker/
├── src/index.ts
├── src/migrate.ts
├── src/mastodon/
│   ├── masto-worker-adapter.ts
│   └── notification-supervisor.ts
└── src/tasks/
    ├── durable-task-executor.ts       # removed after queue migration
    ├── public-giveaway-creation.ts
    ├── public-giveaway-authorization.ts
    ├── public-giveaway-feedback.ts
    └── public-giveaway-result.ts

apps/web/
├── app/[locale]/create/[token]/
├── app/api/auth/mastodon/
└── lib/public-giveaway-runtime.ts

packages/
├── db/
│   ├── src/schema.ts
│   ├── src/public-giveaway-repositories.ts
│   ├── src/job-queue.ts
│   └── src/migrate.ts
├── domain/src/
├── i18n/src/
└── mastodon/src/

tests/
├── compose/
├── e2e/
└── fakes/external/src/mastodon/

doc/
├── init/spec.md
├── init/tech.md
├── testing.md
└── operations/compose.md
```

**Structure Decision**: Keep the existing monorepo ownership. Queue persistence
and transaction adapters live in `packages/db`; protocol classification stays
in `packages/mastodon`; product transitions stay in domain/repositories; Worker
owns all automatic recovery; web owns interactive preservation and retry UI.
No generic resilience package is introduced.

## Implementation and Commit Gates

### Gate 0 — Decision-complete design

Complete specification, clarification, research, data model, contracts, plan,
and quickstart. Record the open-source-first dependency rule and explicitly
justify every custom recovery component.

**Gate**: requirements checklist passes; Speckit analysis reports no unresolved
clarification, retry/queue conflation, or boundary contradiction.

**Commit**: `docs(recovery): plan instance availability handling`

### Gate 1 — Queue and failure-classification foundation

Add `pg-boss` and Cockatiel in their owning workspaces. Introduce the typed
job adapter, declared queues, transactional Drizzle enqueue, one-shot queue
schema migration, runtime `migrate: false`, stable failure classifier, and
request policies. Replace all `durable_tasks` producers/consumers and remove
the handwritten executor only after parity tests pass.

**Gate**: queue adapter unit tests; PostgreSQL integration tests for
transactional commit/rollback, singleton behavior, scheduling, crash recovery,
dead-letter behavior, legacy-task bridge, and schema migration/drift; affected
typechecks; `npm run db:migrations:check`; no runtime `durable_tasks` producer,
claimer, lease loop, or executor remains.

**Commit**: `refactor(worker): adopt postgres durable job queue`

### Gate 2 — Bot ingress and publication continuity

Persist the Bot notification checkpoint and received snapshot, add connect-
buffer-catch-up-live ingestion, and make stream/catch-up overlap idempotent.
Add Bot publication states, accepted timestamps, ambiguous-outcome
reconciliation, permanent-rejection diagnostics, and delivery-time creation
link expiry.

**Gate**: Masto adapter/supervisor unit tests; PostgreSQL tests for atomic
receipt/checkpoint/job enqueue and publication/link transitions; fake transport
tests for disconnect, timeout, reset, rate limit, overlap, Worker crash, and
idempotency-window expiry; system proof for every Bot publication category and
permanent first/post-event rejection.

**Commit**: `feat(worker): recover bot ingress and publications`

### Gate 3 — Interactive organizer recovery

Add durable confirmation drafts, preserve valid pending authorization on
recoverable validation failures, distinguish temporary failures from invalid
authorization, restore drafts after required reauthorization, and return the
existing event after an ambiguous committed submit.

**Gate**: domain and web unit/component tests for error classification, exact
raw value preservation, reauthorization restoration, invalid restored values,
expiry, and idempotent success; integration tests for binding/cleanup; browser
flows for direct-browser and Lucky-to-instance interruption.

**Commit**: `feat(web): preserve creation across instance outages`

### Gate 4 — Freeze recovery and public timeline

Persist the organizer-operation recovery gate and freeze boundary, defer
recoverable reads without consuming a retry limit, resume one snapshot within
the boundary, fail once at expiry, and expose localized deadline, recovery
expiry, actual start, and completion timestamps.

**Gate**: deterministic-clock domain tests; PostgreSQL race/transition tests;
read-model and component accessibility tests; system tests for same/different
origin, partial-page interruption, rate limit, recovery before/at/after default
and non-default windows, and unrelated-origin isolation.

**Commit**: `feat(recovery): defer and resume candidate freezing`

### Gate 5 — Operations, full-system proof, and authority updates

Wire both environment values through `.env.example`, Compose, test context, and
validation. Add queue schema/version, dead-letter, backlog, recovery-gate, and
publication-uncertainty diagnostics. Update product, technical, testing,
operations, localization, component guides, and README only when all behavior
is implemented.

**Gate**: `npm run test:all`; both Compose configuration validations; startup,
graceful shutdown, restart, and queue migration checks; static search for raw
provider leakage, three-attempt terminal behavior, and handwritten task leases;
content-safe artifact review.

**Commit**: `test(recovery): prove instance outage handling`

No staging deployment, live Mastodon call, production release, or data reset is
authorized by this plan.

## Complexity Tracking

No constitution violation requires justification. The two added dependencies
replace general-purpose handwritten infrastructure and do not add a service.
Custom recovery state remains necessary because no queue or retry library can
decide Lucky Mastodon's user-visible expiry, immutable-result, federation, or
authorization rules.
