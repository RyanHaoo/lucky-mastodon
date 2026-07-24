# Data Model: Instance Availability Recovery

PostgreSQL application tables remain authoritative for every user-visible
outcome. The library-managed `pgboss` schema is execution infrastructure and is
never queried by public read models.

## Notification Ingestion Checkpoint

One row identifies the configured Bot notification channel.

| Field | Type | Rules |
| --- | --- | --- |
| `checkpointId` | UUID | Primary key |
| `botInstanceConnectionId` | UUID | Unique FK to the configured Bot connection |
| `lastCommittedNotificationId` | text nullable | Opaque Mastodon cursor; never parsed as an application integer |
| `initializedAt` | timestamptz | First baseline/receipt time |
| `lastCatchupStartedAt` | timestamptz nullable | Operational timestamp |
| `lastCatchupCompletedAt` | timestamptz nullable | Operational timestamp |
| `updatedAt` | timestamptz | Updated only with committed progress |

Invariants:

- exactly one checkpoint exists for the configured Bot connection;
- advancing the cursor occurs in the same transaction as notification
  persistence and job creation;
- no failure path advances past a notification that was not made durable;
- first-start baseline initialization is distinct from processing an inbound
  notification.

## Inbound Notification

The existing entity becomes the durable boundary record rather than a
post-processing audit row.

Added/changed fields:

| Field | Type | Rules |
| --- | --- | --- |
| `processingState` | enum | `received`, `processing`, `deferred`, `accepted`, `ignored`, `failed` |
| `targetPostId` | UUID nullable | Populated for a valid mention snapshot during receipt |
| `receivedVia` | enum | `stream` or `catchup` |
| `processingJobId` | UUID nullable | pg-boss job ID for diagnostics, not product identity |
| `lastFailureCode` | text nullable | Stable content-free code |
| `processedAt` | timestamptz nullable | Terminal processing time |

Existing `notificationId` remains globally unique for the Bot account.
Receipt normalizes the account and target post into existing entity and
representation tables. No raw Mastodon response is stored.

State transitions:

```text
received -> processing -> accepted
                       -> ignored
                       -> deferred -> processing
                       -> failed
```

Repeated stream/catch-up delivery returns the existing row and ensures a job is
present without resetting a terminal outcome.

## Instance Operation Recovery

This entity coordinates Worker-owned outage deferral. It is not an HTTP retry
counter and is not exposed directly to users.

| Field | Type | Rules |
| --- | --- | --- |
| `recoveryId` | UUID | Primary key |
| `instanceConnectionId` | UUID | FK to the exact authoritative connection |
| `operationFamily` | enum | `bot_notifications`, `bot_publication`, `organizer_setup`, `organizer_authorization`, `organizer_freeze` |
| `state` | enum | `waiting`, `probing`, `recovered`, `permanent_failure` |
| `firstFailureAt` | timestamptz | Never moves for one recovery episode |
| `lastFailureAt` | timestamptz | Latest classified recoverable failure |
| `nextProbeAt` | timestamptz nullable | Durable scheduling boundary |
| `retryAfterAt` | timestamptz nullable | Instance-provided lower bound when valid |
| `consecutiveProbeFailures` | integer | Non-negative; backoff input, not a product retry limit |
| `lastFailureCode` | text | Stable code only |
| `recoveredAt` | timestamptz nullable | Set once on successful probe |
| `updatedAt` | timestamptz | Operational timestamp |

Unique active episode:

```text
(instanceConnectionId, operationFamily)
WHERE state IN ('waiting', 'probing')
```

A successful request may close an active episode even if it did not originate
from the scheduled probe. Permanent API outcomes do not enter `waiting`; they
transition the owning mention, publication, authorization, or event directly.

## Bot Publication

The existing outbox record remains the logical exactly-once publication.

Added/changed fields:

| Field | Type | Rules |
| --- | --- | --- |
| `state` | enum | `pending`, `attempting`, `ambiguous`, `deferred`, `published`, `permanent_failed` |
| `contentFingerprint` | text | Hash of normalized kind/reply/visibility/rendered content/link identity |
| `firstAttemptAt` | timestamptz nullable | Set before the first outbound request |
| `lastAttemptAt` | timestamptz nullable | Set before each outbound request |
| `acceptedAt` | timestamptz nullable | Mastodon status `created_at`, including reconciled success |
| `reconciledAt` | timestamptz nullable | Last ambiguity reconciliation |
| `attemptCount` | integer | Outbound POST attempts only; recovery probes do not increment it |
| `lastErrorCode` | text nullable | Stable code |
| `permanentFailedAt` | timestamptz nullable | Required for terminal rejection |

Existing unique `idempotencyKey` identifies the logical post, not an attempt.
Published rows require Mastodon status ID, URL when supplied, and `acceptedAt`.
Permanent failure requires a stable code and never creates a fallback
publication through the same rejected boundary.

State transitions:

```text
pending -> attempting -> published
                     -> ambiguous -> published
                                  -> attempting
                                  -> deferred
                     -> deferred -> attempting
                     -> permanent_failed
```

## Creation Link

Creation links are prepared before their validity clock starts.

Changed fields:

| Field | Type | Rules |
| --- | --- | --- |
| `deliveredAt` | timestamptz nullable | Accepted creation-link status time |
| `validitySecondsApplied` | integer nullable | Configuration captured at acceptance |
| `expiresAt` | timestamptz nullable | `deliveredAt + validitySecondsApplied` |

Checks:

- all three delivery fields are null before accepted publication;
- all three are non-null afterward;
- `validitySecondsApplied > 0`;
- `expiresAt > deliveredAt`;
- delivery fields are immutable after first assignment;
- `usedAt` is null or not earlier than `deliveredAt`.

Undelivered links are not valid browser capabilities even though their
encrypted token already exists for publication rendering. Reconciled
publication uses the matched status's original `created_at`.

## Confirmation Draft

One private draft preserves exact organizer input across temporary failure and
required reauthorization.

| Field | Type | Rules |
| --- | --- | --- |
| `draftId` | UUID | Primary key |
| `creationLinkId` | UUID | Unique FK; cascade delete |
| `organizerAccountId` | UUID | Must match the link organizer |
| `schemaVersion` | integer | Supports explicit future field migration |
| `rawValues` | JSONB | Allowlisted strings for title, deadline, timezone, winner count, visibility, and eligibility |
| `savedAt` | timestamptz | Last explicit submit preservation |
| `expiresAt` | timestamptz | No later than creation-link expiry |

The repository validates key allowlist, string lengths, total encoded size, and
link/organizer binding before write. The draft is excluded from public read
models, queue payloads, OAuth query/state, and diagnostics. Success and link
expiry delete it.

## Public Giveaway Freeze Timing

The giveaway state enum gains `freeze_delayed`.

Added fields:

| Field | Type | Rules |
| --- | --- | --- |
| `freezeStartedAt` | timestamptz nullable | First authoritative freeze work start |
| `freezeBlockedAt` | timestamptz nullable | First recoverable failure that prevents completion |
| `freezeRecoverySecondsApplied` | integer nullable | Configuration captured once |
| `freezeRecoveryExpiresAt` | timestamptz nullable | `freezeBlockedAt + applied seconds` |
| `freezeCompletedAt` | timestamptz nullable | Complete candidate snapshot time |

Checks:

- `freeze_delayed` requires all recovery-boundary fields;
- the recovery boundary is after the first blocked time;
- a completed snapshot requires `freezeCompletedAt`;
- `drawn` and `result_published` require completed freeze and cannot carry a
  freeze-failure code;
- freeze failure has no result or winners;
- boundary fields never move after first assignment.

The existing unique `candidateSnapshots.eventId` guarantees one snapshot.
Partial observations remain private and cannot enter the draw query while the
snapshot status is `collecting`.

## pg-boss Job

The `pgboss` schema is owned and migrated by the library. Lucky Mastodon uses
one primary queue and one dead-letter queue:

```text
lucky_mastodon_work
lucky_mastodon_dead_letter
```

Logical payload:

```text
{
  taskType: stable task discriminator,
  entityId: internal UUID,
  secondaryId?: internal UUID
}
```

Rules:

- no origin, URI, handle, content, token, credential, provider body, or raw
  error enters a job payload;
- every job has a deterministic singleton key derived from task type and
  internal entity IDs;
- scheduled-job retention is greater than `startAfter - createdAt` plus the
  declared cleanup margin;
- expected permanent/recoverable outcomes complete the current job after their
  domain transaction;
- only unexpected execution failures consume queue retries or reach dead letter.

## Legacy Durable Task Migration

The existing `durable_tasks` table becomes read-only during cutover.

Temporary migration fields:

| Field | Type | Rules |
| --- | --- | --- |
| `migratedJobId` | UUID nullable | pg-boss job created for this runnable row |
| `migratedAt` | timestamptz nullable | Same transaction as job creation |

Pending, retry-pending, and claimed rows are migrated; succeeded and failed rows
remain audit history. The bridge is restart-safe: an existing `migratedJobId`
is never enqueued again. Worker startup fails while a runnable row lacks a
migration receipt. No runtime code writes, claims, retries, or executes this
table after cutover. Physical removal follows after the rollback window.
