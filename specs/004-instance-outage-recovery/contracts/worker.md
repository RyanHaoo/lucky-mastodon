# Worker Contract

## Received Mention Boundary

The guarantee begins when one normalized notification has committed through:

```text
stream or REST catch-up
  -> account/target representation upsert
  -> inbound notification insert
  -> checkpoint advance
  -> pg-boss job insert
```

All writes share one PostgreSQL transaction. Returning from the ingestion
callback before commit is prohibited.

The processing job payload is:

```text
{
  taskType: "process_mention_notification",
  entityId: inboundNotificationId
}
```

It loads the stored target/account snapshot and never requires
`GET /api/v1/notifications/:id` for correctness.

## Stream Session and Catch-Up

For each connection:

1. establish the Masto.js notification stream with its internal reconnect
   disabled;
2. begin buffering normalized stream notifications;
3. load the durable checkpoint;
4. page `GET /api/v1/notifications` with `types[]=mention`, `limit=80`, and
   `min_id=<checkpoint>`;
5. process returned pages oldest-first until the head is reached;
6. flush buffered notifications in stream receipt order, relying on unique IDs
   rather than cross-source ordering for overlap correctness;
7. continue live stream ingestion;
8. on disconnect, close the session, classify, defer/probe, and repeat.

If no checkpoint exists, establish/buffer the stream, read the newest retained
notification as a baseline without processing the historical page, commit the
baseline, then ingest buffered notifications. Existing databases initialize
from the newest stored inbound notification before using the no-history rule.

Any catch-up page failure leaves the cursor at the last committed notification.
Stream/catch-up overlap is expected and must not duplicate processing.

## Job Dispatch

The primary queue accepts only the current allowlisted task discriminators.
Each uses internal IDs and one deterministic singleton key:

```text
process_mention_notification:<inboundNotificationId>
publish_creation_link:<creationLinkId>
publish_event_notification:<eventId>
publish_unsupported_feedback:<inboundNotificationId>
close_public_giveaway:<eventId>
check_event_authorization:<eventId>
publish_authorization_renewal:<renewalLinkId>
freeze_favorite_candidates:<eventId>
finalize_public_giveaway_snapshot:<snapshotId>
wait_public_randomness:<eventId>
publish_result_notification:<eventId>
cleanup_event_authorization:<eventId>
recover_instance_operation:<recoveryId>
reconcile_bot_publication:<publicationId>
```

The dispatcher validates the payload before loading domain data. New task types
update the union, validator, handler registry, migration bridge, tests, and this
contract together.

## Bot Publication

Before POST:

- lock/load the one publication;
- no-op if already published or permanently failed;
- render localized content from stored domain data;
- verify recipient/reply/visibility binding;
- compute/verify the stored fingerprint;
- set `firstAttemptAt` once and `lastAttemptAt` for this attempt; and
- use the stored idempotency key.

On definite success, atomically store Mastodon status identity, status
`created_at`, published state, and any creation-link delivery fields.

On ambiguous failure:

1. set `ambiguous`;
2. list the Bot account's statuses no earlier than `firstAttemptAt`, paging
   within a configured safety bound;
3. match exact reply target, visibility, normalized rendered text, and
   publication-specific link/message fingerprint;
4. treat one exact match as success;
5. treat multiple matches as operator-visible uncertainty;
6. retry the POST only on definitive absence; and
7. defer if reconciliation itself is recoverably unavailable.

Mastodon acceptance ends the publication guarantee. Later federation failure
or post deletion does not create a new publication job.

## Publication Failure

Recoverable classes set `deferred` and enter the Bot-publication recovery gate.
Permanent classes set `permanent_failed` immediately.

- For a first creation/unsupported response, retain the inbound notification
  operator outcome and do not attempt a fallback post.
- For an existing event, public read models expose the failed publication
  state while retaining frozen event/result data.
- No failure message may claim the organizer was notified unless its own
  publication was accepted.

## Organizer Preparation

A received supported mention may require authoritative organizer instance work
before a creation link can be published. Recoverable failure sets the inbound
notification to `deferred` and enters `organizer_setup` recovery. Recovery
continues from the stored mention snapshot and creates at most one connection,
link, publication, and job through existing identity/unique constraints.

Permanent authorization, validation, identity, safety, or compatibility
outcomes create the existing localized feedback publication when possible.
Permanent rejection of that Bot feedback follows the first-response rule.

## Freeze

The close/freeze handler distinguishes:

- permanent organizer validation failure: terminal event failure;
- recoverable failure before the captured boundary: `freeze_delayed`;
- recoverable failure at/after the boundary: terminal freeze failure;
- success: resume/complete the unique snapshot and continue immutable draw.

Rate limit is recoverable. A valid `Retry-After` cannot move work beyond the
persisted freeze boundary; the boundary wins.

## Health and Diagnostics

Worker process health remains liveness, not dependency readiness. Instance
outage must not make the process unhealthy while it can persist/defer work.

Operator diagnostics expose:

- stream connected/disconnected and catch-up lag count;
- queue ready/deferred/active/dead-letter counts;
- recovery family/state/next probe;
- internal mention/event/publication/job IDs and stable code;
- permanent first-response rejection and publication uncertainty.

No diagnostic exposes raw post content, protected links, account handles,
provider responses, credentials, candidate data, or job payload dumps.
