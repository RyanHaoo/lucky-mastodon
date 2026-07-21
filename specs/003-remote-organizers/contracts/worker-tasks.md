# Worker Task Contracts

## Global Rules

- Durable task payloads contain internal UUIDs or Bot-local notification IDs
  only. They never contain origins, canonical URIs, callback values, protected
  link tokens, OAuth application credentials, event user tokens, candidate
  pages, block data, or response bodies.
- Handlers load current bindings transactionally, then construct the exact
  trusted Bot-origin or guarded remote-origin adapter.
- Idempotency keys identify the logical transition, not an attempt number.
- Remote failures map to stable codes. Retryable timeout/network/rate-limit/5xx
  outcomes may reschedule through the existing `retry_pending` state under a
  bounded task-specific policy. Identity, origin, redirect, scope, malformed
  response, block, and 4xx compatibility failures are terminal.
- Logs include task type, internal task/event ID, attempt count, and stable code
  only. They exclude external payloads and secrets.

## Mention Preparation

Existing task:

```text
process_mention_notification
payload: { notificationId }
idempotency: one accepted/ignored record per Bot notification
```

Remote-supported behavior:

1. load the Bot notification through the trusted Masto.js adapter;
2. classify supported visibility and direct Bot mention;
3. require canonical status and actor URIs from the normalized Status DTO;
4. normalize and require one matching home origin;
5. reject the current operator block before remote contact;
6. run guarded OAuth compatibility metadata checks;
7. load or create the exact encrypted remote registration;
8. transactionally upsert canonical organizer/target bindings, record the
   notification, create at most one creation link bound to the registration,
   and enqueue one creation-link publication.

Duplicate notification IDs, alternate Bot-local representations with the same
canonical status URI, concurrent execution, and task retry converge on one
target, link, and publication. A lost app-registration response may create an
orphan remote application but cannot create duplicate local links/events.

Before link creation, transient remote network/server/rate-limit failures use a
small bounded retry budget. Exhaustion or terminal incompatibility records a
stable reason and enqueues the existing localized unsupported-feedback path
when a safe Bot reply target is available.

## Authorization Health

New task:

```text
check_event_authorization
payload: { eventId }
idempotency: check_event_authorization:<eventId>
runAt: deadline minus 24 hours
```

Schedule only when event creation occurs at least 24 hours before its deadline.
On execution:

- no-op for terminal events, deleted authorization, or an already-created
  renewal link;
- verify credentials at the event authorization's issuing origin and require
  exact actor/home-account binding;
- valid authorization completes without publication;
- 401/403 means invalid authorization;
- operator-blocked invalid authorization produces no renewal link;
- invalid, non-blocked authorization transactionally creates one renewal link
  and enqueues one direct warning publication;
- transient remote failure retries within a bounded window that finishes
  before the deadline and never treats availability as revocation.

## Renewal Warning Publication

New task:

```text
publish_authorization_renewal
payload: { renewalLinkId }
idempotency: publish_authorization_renewal:<renewalLinkId>
```

Load and decrypt the protected renewal token only inside the handler. Publish a
localized direct Bot reply mentioning the organizer and linking to the web
renewal page. Bot publication uses the trusted configured Bot adapter and the
existing publication allowance/idempotency boundary.

Repeated execution returns the stored published result. Expired, used, missing,
or operator-blocked links do not publish. Publication failure records a stable
code without exposing the renewal URL/token.

## Close and Freeze

Existing close/freeze tasks continue to own state advancement. Before remote
candidate collection:

1. load/decrypt the active event token and exact issuing registration/origin;
2. verify credentials and exact organizer actor/home-account binding;
3. read the home-local target status and require exact status URI, actor URI,
   supported visibility, and home-local status/account IDs;
4. paginate favorites and organizer blocks only through that origin;
5. upsert/deduplicate actor URIs and apply block exclusions by actor URI;
6. preserve existing 5,000-candidate limit, snapshot completion, draw, and
   publication rules.

The operator admission block is intentionally not consulted for confirmed
events. Destination safety, cross-origin redirect rejection, authorization,
identity, and bounded remote-failure checks still apply.

A failed validation or exhausted remote read moves the event through the
existing visible freeze-failure path, enqueues authorization cleanup, and
produces no winner. Once the snapshot is complete, later remote changes do not
alter it.

## Authorization Cleanup

New task:

```text
cleanup_event_authorization
payload: { eventId }
idempotency: cleanup_event_authorization:<eventId>
```

Enqueue after result publication or freeze failure. The handler:

1. locks/loads an authorization whose state is `cleanup_pending`;
2. decrypts the event token and exact issuing client credentials in memory;
3. attempts one bounded, origin-guarded, idempotent `/oauth/revoke` request;
4. in a finally-style repository transaction, clears encrypted user-token
   ciphertext and records attempted/outcome/deleted timestamps;
5. treats repeated execution after deletion as success.

Remote timeout, outage, denial, invalid client, or malformed response yields
`remote_revocation_unconfirmed` but never postpones local deletion. Remote
application registration secrets remain because other confirmed events and
their cleanup may still reference that registration.

## Bounded Retry Contract

Extend the durable executor/store with explicit retry scheduling rather than
sleeping inside handlers:

```text
TaskHandlerError = {
  code: stable code,
  retryable: boolean,
  retryAt?: timestamp
}
```

The repository changes a claimed task to `retry_pending`, clears its lease, and
sets `runAt` only when the handler marks the stable code retryable and the
task-specific attempt/deadline budget remains. Otherwise it records `failed`.
No task holds a database transaction or Worker lease while waiting for remote
time to pass.

Suggested maximums for planning/task decomposition:

| Task | Remote retry budget |
| --- | --- |
| mention preparation GET/probe | 3 total attempts with bounded backoff |
| app registration POST | no automatic retry after an ambiguous transport result; a new mention may restart safely |
| authorization health | bounded retries ending before deadline |
| candidate page/freeze | existing event retry/failure window, never beyond terminal freeze decision |
| Bot publication | existing idempotent publication policy |
| authorization cleanup | one remote attempt, then mandatory local deletion |

Exact backoff constants stay Worker-owned and deterministic-clock tested.
