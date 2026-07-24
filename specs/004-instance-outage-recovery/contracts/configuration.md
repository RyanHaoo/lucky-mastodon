# Configuration Contract

## Availability Durations

| Variable | Required | Default | Consumers | Applied when |
| --- | --- | ---: | --- | --- |
| `CREATION_LINK_VALIDITY_SECONDS` | No | `172800` | Worker | Bot host first accepts the creation-link post |
| `FREEZE_RECOVERY_WINDOW_SECONDS` | No | `86400` | Worker | First recoverable organizer failure blocks freeze |

Parsing rules:

- trim surrounding ASCII whitespace;
- require base-10 digits only;
- reject signs, decimals, exponent notation, units, separators, empty strings,
  zero, and values greater than `2147483647`;
- convert to an integer number of seconds without floating-point rounding;
- reject startup with the variable name and a content-free reason;
- never silently fall back when a non-empty configured value is invalid.

Both values are copied into the affected domain record when applied. Later
environment changes affect only links accepted or freeze windows first opened
after the change.

Both values are passed to Worker, which owns the transitions where they are
captured. Web validates and displays only persisted expiry/boundary values; it
does not receive or recompute current deployment durations.

## Queue Configuration

No Redis, hosted queue URL, or queue credential is introduced. `pg-boss` uses
the existing `DATABASE_URL` and library schema name `pgboss`.

Declared runtime behavior:

| Setting | Value |
| --- | --- |
| primary queue | `lucky_mastodon_work` |
| dead-letter queue | `lucky_mastodon_dead_letter` |
| primary policy | `exclusive`, extended by deterministic singleton key |
| low-latency dispatch | PostgreSQL `LISTEN/NOTIFY` with polling fallback |
| local concurrency | bounded in one Worker process |
| unexpected execution retries | library exponential backoff with jitter, then dead letter |
| expected instance outage | domain deferral and replacement/probe job; not queue retry |
| runtime migrations | disabled in web and Worker |

Queue schema installation/upgrades and queue declaration occur only in
`npm run db:migrate`. Runtime startup verifies that the installed schema is
compatible and that no runnable legacy task lacks a migration receipt.

The job's retention value must always exceed its future `startAfter` interval
plus seven days. Completed primary jobs may be deleted after seven days.
Dead-letter jobs retain stable diagnostic metadata for 30 days. Exact numbers
are constants in the database adapter and are covered by integration tests,
not hoster-tunable environment surface.

## Request Policy Constants

Cockatiel policies are code-owned, typed, and deterministic-clock tested:

- idempotent Worker reads: at most four attempts inside a 30-second operation
  budget, exponential jitter starting at 250 ms and capped at 2 seconds;
- interactive web reads/writes: at most two attempts inside the existing
  request timeout so the page can return retry guidance promptly;
- ambiguous Bot writes: reconcile before another POST; at most one repeat POST
  in one in-process operation;
- valid `Retry-After`: never retry before it; hand off to durable deferral or
  interactive retry guidance when it does not fit the current request budget;
- permanent classification: zero retries.

These values do not limit how long Worker-owned product work remains deferred.
Publication waits until success/permanent rejection; freeze waits until its
persisted recovery boundary.

## Compose and Examples

Update together:

```text
.env.example
compose.yaml
tests/compose/validation.env
tests/compose/context.ts
tests/compose/assertions.ts
doc/operations/compose.md
```

Tracked files contain only defaults or deterministic fake values. System tests
override each duration once to prove capture semantics without waiting in real
time.

## Diagnostics

Allowed:

- parsed duration seconds;
- internal connection/recovery/publication/job UUIDs;
- operation family, queue name, state, attempt count, next probe time;
- stable content-free failure code;
- queue depth, dead-letter count, schema version/drift category;
- checkpoint lag count and catch-up timestamps.

Never log:

- target or Bot-post content/fingerprint inputs;
- complete origins or provider URLs when not already approved operational data;
- protected creation/renewal links or token digests;
- OAuth data, credentials, candidate/block pages, handles, actor/status URIs;
- raw provider errors, response bodies, or pg-boss job payload dumps.
