# Research: Instance Availability Recovery

Research was completed on 2026-07-24 against the current repository and the
upstream open-source project and Mastodon documentation linked below.

## Decision: Use pg-boss for Durable Jobs

Use `pg-boss` 12.26.x as the Worker job engine and remove the handwritten
`durable_tasks` table, lease repository, polling loop, and generic
three-attempt terminal rule.

`pg-boss` is a Node/PostgreSQL queue built on `SKIP LOCKED`. Its current
release supports Node 22.12+, PostgreSQL 13+, Drizzle transaction adapters,
future `startAfter` scheduling, exponential retry backoff, dead-letter queues,
heartbeats, job deferral, queue concurrency policies, optional
`LISTEN/NOTIFY`, queue statistics, schema drift inspection, and graceful
shutdown. It therefore fits Node.js 24 and the existing PostgreSQL-only Compose
deployment without Redis or another control plane.

The Drizzle adapter is the decisive requirement: `send()` can execute through
the repository's existing transaction, so an event/publication/mention write
and its job either commit together or roll back together. See the
[pg-boss project](https://github.com/timgit/pg-boss),
[transaction adapter contract](https://timgit.github.io/pg-boss/api/adapters),
[job options](https://timgit.github.io/pg-boss/api/jobs), and
[queue policies](https://timgit.github.io/pg-boss/api/queues).

Application tables remain the business source of truth. Queue delivery is not
treated as proof that a Mastodon side effect happened exactly once. Handlers
load domain records, perform idempotent transitions, and complete repeated jobs
as no-ops. Queue payloads contain only internal IDs.

Recoverable instance outage is deliberately not represented by `retryLimit`.
A handler catches the classified failure, transactionally records deferred
domain state and schedules a replacement/probe job, then completes the current
job. The library retry counter is reserved for unexpected handler or database
execution failure. This preserves the distinction the feature requires:

- **queue deferral** waits as long as the product permits for an unavailable
  dependency;
- **request retry** repeats a safe call within a small time budget; and
- **permanent failure** records the applicable outcome immediately.

Queue schema management joins the existing one-shot migration workflow.
Migration starts pg-boss with schema mutation enabled, declares queues, checks
version/drift, and stops. Web and Worker runtime use `migrate: false`; Worker
alone registers consumers.

Existing runnable `durable_tasks` cannot be discarded. During a maintenance
cutover with web and Worker stopped, a migration bridge reads pending,
retry-pending, and claimed legacy rows, creates equivalent pg-boss jobs through
the Drizzle transaction adapter, and stores each returned job ID before commit.
Worker startup rejects any unmigrated runnable row. The legacy table is then
read-only for one rollback window; its executor and all runtime writes are
removed immediately, while physical table removal is deferred to a later
schema-cleanup migration.

### Alternatives considered

- **Graphile Worker**: PostgreSQL-native, mature, and capable of scheduling,
  backoff, job keys, and graceful shutdown. Its standard JavaScript
  `WorkerUtils.addJob` owns a separate connection rather than accepting the
  repository's current transaction. Calling its SQL function directly could
  recover atomicity, but that is a lower-level integration than pg-boss's
  supported Drizzle adapter.
- **BullMQ**: mature, but adds Redis to the baseline deployment and operations
  surface for no product need.
- **Temporal or a hosted workflow service**: strong workflow semantics but a
  disproportionate new service/control plane for one community deployment.
- **Retain the custom executor**: rejected because leasing, polling, retry
  timing, crash recovery, scheduling, graceful shutdown, and diagnostics are
  common queue concerns already covered by a maintained library.

## Decision: Use Cockatiel for Request-Level Resilience

Use Cockatiel 4.0 for bounded per-request timeout, cancellation, retry,
backoff, jitter, and policy events. It is an MIT-licensed TypeScript resilience
library with no runtime dependencies and supports Node 22+. Its policies can
handle selected error types or results and compose retry, timeout, and circuit
breaker behavior. See the
[Cockatiel package](https://www.npmjs.com/package/cockatiel).

Lucky Mastodon supplies the Mastodon-specific classifier; Cockatiel supplies
the general mechanics. Policies retry only:

- idempotent reads after timeout, reset, network failure, selected temporary
  responses, or rate limit;
- Bot publication POSTs carrying the same logical idempotency key, subject to
  ambiguous-outcome reconciliation; and
- other writes only when the adapter can prove the previous attempt was not
  sent.

Definitive authorization, permission, validation, missing-resource, identity,
safety, blocked-origin, and compatibility outcomes are outside the policy and
return immediately. `Retry-After` is respected. If its delay exceeds the
in-process budget, Worker work is durably deferred and web work returns retry
guidance.

Cockatiel's serializable circuit-breaker state is not used as the authoritative
outage coordinator. Persisting a generic breaker snapshot cannot atomically
express per-event freeze expiry, queue release, public progress, or
same-origin/different-capability isolation. The project-owned recovery record
therefore remains a domain/infrastructure coordination entity, while
Cockatiel prevents handwritten timeout/backoff loops inside individual calls.

### Alternatives considered

- **p-retry**: mature and focused, but Cockatiel covers the required timeout,
  cancellation, result/error classification, policy events, and future breaker
  use through one typed dependency.
- **Ky**: mature HTTP retry behavior, but adopting it would replace or wrap the
  existing Masto.js and guarded Fetch protocol clients rather than just supply
  resilience mechanics.
- **Handwritten retry helpers**: rejected because abort handling, jitter,
  timing, event observation, and policy composition are common and easy to
  implement inconsistently.

## Decision: Keep Masto.js and Add Durable Notification Catch-Up

Keep Masto.js 7.12 for the configured Bot REST and streaming channel. It already
normalizes the protocol integration used by the Worker. Do not rely on a
stream reconnect alone: Mastodon streaming emits live notification events but
does not replay a disconnected interval.

Mastodon's REST notification collection supports `min_id`, `since_id`,
`max_id`, filtering to mention types, a maximum page size of 80, and Link-based
pagination. The Worker will establish/buffer the live stream, page forward from
its durable committed checkpoint, persist catch-up notifications oldest-first,
then flush buffered overlap and enter live consumption. See the official
[notifications API](https://docs.joinmastodon.org/methods/notifications/),
[streaming API](https://docs.joinmastodon.org/methods/streaming/), and
[pagination guidance](https://docs.joinmastodon.org/api/guidelines/).

The checkpoint advances only in the same transaction that persists the
normalized notification and enqueues its processing job. The unique Mastodon
notification ID makes catch-up/stream overlap safe.

This coordinator remains project-owned because it defines the feature boundary:
when a notification becomes durable, how a first deployment avoids replying to
unbounded history, and how an input snapshot remains usable after the Bot host
goes down. Those are not generic WebSocket retry concerns.

## Decision: Persist the Received Mention Snapshot

Change ingestion so the stream/catch-up notification itself, not a later
single-notification GET, supplies the durable Bot-observed snapshot.

The ingestion transaction upserts the Bot-observed account, target post, and
connection-scoped representations; records the inbound notification; advances
the checkpoint; and creates the processing job. Later processing loads those
records and resolves the authoritative organizer connection. A Bot-host outage
after receipt therefore cannot erase the Worker's starting point.

No raw provider response is stored. Existing normalized snapshot fields hold
the content, warning, visibility, actor/status identity, URL, publication time,
and observed time. Queue payloads carry only `inboundNotificationId`.

## Decision: Separate Operation Families in Durable Recovery State

Persist recovery state by `instanceConnectionId` and operation family:

```text
bot_notifications
bot_publication
organizer_setup
organizer_authorization
organizer_freeze
```

Whole-instance downtime may open several records independently. A streaming
failure does not automatically block REST publication; one organizer does not
block another; interactive web work does not wait behind a stale Worker gate.
When Bot host and organizer share an instance connection, each operation still
receives the same temporary/permanent classification without conflating its
separate user-facing progress.

The recovery record stores only timestamps and stable codes. Probes use
exponential jitter capped below the five-minute recovery target. A successful
probe releases related deferred work. A permanent response closes the
applicable product journey rather than opening a gate.

This state is custom because its key, lifetime, release behavior, and public
consequences are product-specific. A generic circuit breaker alone cannot
represent them.

## Decision: Reconcile Ambiguous Bot Publications Before Reposting

Mastodon accepts an `Idempotency-Key` for status creation, but the official
contract retains keys for only up to one hour. See
[Post a new status](https://docs.joinmastodon.org/methods/statuses/).

Continue using one stable key per logical publication, but do not assume that
key is sufficient after a long outage. Persist a deterministic fingerprint
from the publication kind, reply target, visibility, localized rendered
content, and protected/public link identity. After a timeout or reset that may
have occurred after request transmission:

1. mark the publication outcome ambiguous;
2. list the Bot's own statuses from the first-attempt time;
3. normalize and compare the exact fingerprint without logging content;
4. record a match as the original success; and
5. POST again only after definitive absence, using the same key.

Creation, unsupported, and renewal replies also have a unique reply or link
binding. Event and result messages have a unique event/kind binding. A returned
or reconciled status `created_at` is the acceptance time.

The protocol cannot prove acceptance if the instance both loses the response
and removes the accepted status before reconciliation. That external deletion
is outside the stated outage assumptions; it must become operator-visible
uncertainty rather than trigger an unbounded blind repost.

## Decision: Apply Creation-Link Validity at Accepted Publication

Use environment variable `CREATION_LINK_VALIDITY_SECONDS`, default `172800`
(48 hours). A newly prepared link has `deliveredAt`, `expiresAt`, and
`validitySecondsApplied` unset. The successful publication transaction sets:

```text
deliveredAt = accepted Mastodon status created_at
validitySecondsApplied = current parsed configuration
expiresAt = deliveredAt + validitySecondsApplied
```

This makes configuration changes apply to links accepted afterward and prevents
pre-delivery Bot-host downtime from consuming validity. Reconciliation uses the
original matched status time. Post-delivery organizer downtime never changes
the stored expiry.

## Decision: Capture the Freeze Recovery Boundary Once

Use environment variable `FREEZE_RECOVERY_WINDOW_SECONDS`, default `86400`
(24 hours). On the first recoverable organizer failure that blocks freeze,
atomically capture:

```text
freezeBlockedAt = now
freezeRecoverySecondsApplied = current parsed configuration
freezeRecoveryExpiresAt = now + freezeRecoverySecondsApplied
state = freeze_delayed
```

Later retries and configuration changes do not move the boundary. The same
unique candidate snapshot may retain internal observations and cursor state,
but it is neither public nor drawable until complete. Recovery before the
boundary resumes it. A transaction at or after the boundary marks snapshot and
event failed, records no result, and enqueues one failure publication.

## Decision: Persist Exact Interactive Confirmation Drafts

Store one versioned, creation-link-bound confirmation draft after a recoverable
submit failure and before redirecting for required reauthorization. Preserve
the raw submitted strings, not only parsed valid values, so a deadline or count
that became invalid remains visible with normal field errors.

The draft is private, bound to creation link, organizer, and session/grant
context, expires no later than the creation link, and is deleted after event
success or link expiry. It is never placed in query parameters, OAuth state,
public read models, logs, or queue payloads.

## Decision: Test the State Machines Below Transport E2E

- Unit tests own failure classification, policy selection, backoff bounds,
  fingerprint matching, draft restoration, and deterministic-clock transitions.
- PostgreSQL integration tests own atomic receipt/checkpoint/job enqueue,
  pg-boss transaction rollback, singleton scheduling, publication acceptance,
  link expiry, recovery gates, freeze races, and submit idempotency.
- Typed external fakes own stream gaps, REST catch-up pagination, timeout,
  reset, rate limit/`Retry-After`, ambiguous POST acceptance, permanent
  rejection, and independent origins.
- Compose/Playwright own selected user-visible journeys, exactly-once accepted
  posts, localized timeline/draft behavior, restart recovery, queue migration,
  graceful shutdown, and content-safe diagnostics.

Automated tests never call live Mastodon. Library behavior is exercised through
the project adapter rather than copied into application tests.
