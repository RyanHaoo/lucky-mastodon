# Recovery and Failure Contract

## Classification

Every Mastodon operation returns or throws one stable classification before
Worker/web policy decides what to do.

| Class | Examples | Request policy | Worker outcome | Interactive outcome |
| --- | --- | --- | --- | --- |
| definite recoverable | connection refused before send, DNS/TLS/network failure, 408/429/5xx, temporary invalid response | safe bounded retry when idempotent | durable deferral after budget | preserve context and show retry |
| ambiguous recoverable | timeout/reset after request may have reached server | reconcile side effects; reads may retry | durable reconciliation/deferral | idempotent submit lookup, otherwise retry guidance |
| permanent authorization/permission | 401, 403, insufficient scope | none | renewal/failure/permanent publication outcome | authorization/renewal guidance |
| permanent validation/resource | 400/404/422, deleted target, identity mismatch | none | ignored/failed event or publication | field/stopping guidance |
| permanent safety/compatibility | blocked/unsafe origin, redirect violation, unsupported OAuth/API | none | unsupported/failure outcome | stopping guidance |

Provider-specific adapters may refine status mapping, but cannot turn a
permanent class into recoverable merely because repeated execution is possible.
Raw exceptions never cross the adapter boundary.

## Request Retry

Cockatiel owns timeout, abort propagation, exponential backoff, jitter, and
policy events. Lucky Mastodon owns the predicates.

An operation is eligible only when:

- it is a read with no external side effect; or
- it is a Bot publication using its existing idempotency key and any ambiguous
  predecessor has been reconciled; or
- the adapter proves a write failed before request transmission.

Rate limiting follows a valid `Retry-After` date/delta. A delay that cannot fit
the current operation budget is not slept through: Worker records `retryAfterAt`
and defers; web returns localized temporary guidance.

Exhausting the request budget returns a recoverable classification. It never
converts the failure to permanent and never determines the lifetime of
Worker-owned work.

## Worker Outage Deferral

On recoverable failure:

1. lock or create the active recovery record for exact connection/family;
2. record stable code and timing;
3. apply valid `Retry-After` as a lower bound;
4. compute a full-jitter probe time beginning at 30 seconds and capped at
   120 seconds;
5. persist the owning mention/publication/event as deferred;
6. create one singleton recovery/progress job in the same transaction, except
   that the long-lived notification supervisor owns its own timed reconnect;
   and
7. complete the current pg-boss job.

No transaction or active job is held while waiting. Repeated affected jobs
observe the same gate and coalesce behind its singleton probe. A successful
normal request or probe marks it recovered and creates the required pending
jobs. Failed probes repeat without a fixed count.

For `bot_notifications`, the supervisor persists the same recovery episode,
waits until `nextProbeAt`, reconnects, runs catch-up, and closes the episode
after the stream/catch-up boundary is healthy. A queue job does not own the
long-lived stream.

The product boundary supplies the only terminal clock:

- Bot ingress reconnect continues while Worker runs;
- Bot publication continues until accepted or permanently rejected;
- pre-link organizer preparation continues until a permanent stopping outcome;
- freeze continues only before `freezeRecoveryExpiresAt`;
- creation links themselves expire at their delivered expiry;
- interactive browser actions are never executed automatically.

## Recovery Isolation

The key is `(instanceConnectionId, operationFamily)`.

- Bot stream failure does not block Bot REST publication.
- Bot publication failure does not block organizer reads.
- One organizer connection does not block another.
- Setup/authorization rate limiting does not automatically delay freeze reads
  unless that family also fails.
- When Bot and organizer share the same connection, each family records its own
  progress while retaining the same temporary/permanent user semantics.

Web does not reject a fresh interactive request solely because a Worker
recovery record is open. It attempts the bound operation and may close stale
recovery state on success.

## Freeze Boundary

At the first recoverable failure preventing a complete freeze:

```text
freezeBlockedAt = now
freezeRecoverySecondsApplied = configured seconds
freezeRecoveryExpiresAt = now + configured seconds
state = freeze_delayed
```

Before the boundary, each recovery job:

- revalidates event and authorization;
- resumes the same unique snapshot and cursor;
- keeps all observations private;
- completes freeze/result once on success; or
- defers again on a recoverable outcome.

At or after the boundary, one transaction:

- changes incomplete snapshot to failed;
- changes event to failed with stable freeze-unavailable code;
- clears no completed snapshot/result because none may exist;
- enqueues authorization cleanup and one failure publication; and
- makes later recovery a no-op.

## Unexpected Job Failure

Programming errors, invalid job payloads, or PostgreSQL execution errors not
classified as product outcomes use pg-boss's bounded retry/backoff. Exhaustion
moves the job to the dead-letter queue and emits operator diagnostics.

An invalid payload is terminal immediately when safely attributable to a
version/contract error; it must not be reinterpreted as instance outage.
Dead-letter state is operational, not a public event state. If the affected
domain record lacks a terminal outcome, an operator-visible health failure
must remain until repaired/redriven.

## Shutdown and Restart

SIGTERM order:

1. stop accepting new stream events and close the subscription;
2. stop pg-boss workers gracefully with the configured timeout;
3. abort active Mastodon requests through their signals;
4. close pg-boss and application database pools;
5. stop the health server.

Checkpointed notifications, queued jobs, deferred recovery, publications,
drafts, and freeze boundaries survive restart. Active pg-boss jobs use
heartbeat/expiration recovery and still pass through idempotent domain
transitions when fetched again.
