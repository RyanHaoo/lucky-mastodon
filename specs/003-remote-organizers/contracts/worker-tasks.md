# Worker Task Contracts

## Global Rules

- Durable payloads contain internal UUIDs or Bot notification IDs only. They do
  not contain origins, canonical URIs, OAuth data, protected tokens,
  credentials, candidate/block pages, or provider responses.
- Handlers load one required `instanceConnectionId` and resolve the common
  instance gateway. Business handlers never compare with Bot origin, inspect
  connection provisioning, or select a local/remote mode.
- Masto.js is used only for Bot notification, streaming, and publication work.
- Idempotency keys identify logical transitions, not attempts.
- Retryable timeout/network/rate-limit/5xx errors may schedule bounded retries.
  Identity, representation collision, unsafe destination, redirect, scope,
  malformed response, admission, and other stable compatibility errors are
  terminal unless explicitly stated.
- Logs contain task type, internal IDs, attempt count, and stable code only.

## Mention Preparation

```text
process_mention_notification
payload: { notificationId }
idempotency: one accepted/ignored record per Bot notification
```

Uniform behavior for every organizer origin:

1. load the Bot notification through the Bot-channel adapter;
2. validate supported visibility and direct Bot mention;
3. normalize available actor/status URIs and exact status URL;
4. determine the authoritative source origin without comparing it with the Bot
   origin;
5. resolve one admitted instance connection, provisioning it when necessary;
6. transactionally upsert organizer/target global identities and their
   Bot-observed representations;
7. create at most one creation link with a required connection binding; and
8. enqueue one creation-link Bot publication.

Canonical URI is preferred for convergence. If missing, the connection-scoped
Mastodon ID is used. Alternate representations attach only after exact
resolution; collisions fail closed. Duplicate notifications, concurrent work,
and retries converge on one target, link, and publication.

Transient connection probes use a small bounded retry budget. An ambiguous
dynamic registration POST is not automatically repeated. Exhausted or terminal
compatibility failure records a stable reason and uses existing localized
unsupported feedback when a safe Bot reply representation exists.

## Authorization Health

```text
check_event_authorization
payload: { eventId }
idempotency: check_event_authorization:<eventId>
runAt: deadline minus configured authorization-check lead time
```

The lead time defaults to 24 hours. Schedule for every event confirmed at least
the configured lead time before its deadline. Events with less time remaining
proceed directly to freeze-time validation. No legacy backfill is required
because the database is reset to the fresh baseline.

Execution:

- no-op for terminal events, deleted credentials, or an existing renewal link;
- load the required connection and verify credentials through the common
  gateway;
- match the organizer by canonical actor URI when present, otherwise by exact
  connection-scoped representation;
- treat valid authorization as completion without publication;
- treat 401/403 as invalid authorization;
- create one renewal link and one direct warning publication for eligible
  invalid authorization;
- do not create or publish renewal when the connection origin is currently
  blocked; and
- retry transient instance failures within a bounded window ending before the
  deadline without interpreting availability failure as revocation.

## Renewal Warning Publication

```text
publish_authorization_renewal
payload: { renewalLinkId }
idempotency: publish_authorization_renewal:<renewalLinkId>
```

Load and decrypt the protected renewal token only inside the handler. Publish a
localized direct Bot reply mentioning the organizer by fully qualified handle
and linking to the existing renewal page. Repeated execution returns the stored
publication. Expired, used, missing, or blocked links do not publish.

## Close and Freeze

Existing close/freeze tasks use one event lifecycle:

1. load/decrypt the event token and required connection;
2. verify the organizer through the common gateway and identity algorithm;
3. revalidate the authoritative target representation, author, canonical URI
   when known, and supported visibility;
4. paginate favorites and organizer blocks through that same connection;
5. normalize every result into Account plus AccountRepresentation;
6. deduplicate favorites and exclusions by Account UUID; and
7. preserve the 5,000-candidate cap, snapshot completion, draw, and publication
   behavior.

For draw material, use canonical actor URI when present; otherwise use
`mastodon-account:<origin>:<id>` from the event connection representation.
Persisted snapshot material does not change if a URI is learned later.

Admission blocking is intentionally not consulted for confirmed event reads.
Transport safety, authorization, identity, response bounds, and bounded failure
rules remain enforced. Exhausted validation/read failure enters the existing
visible freeze-failure path, enqueues cleanup, and produces no winner.

## Authorization Cleanup

```text
cleanup_event_authorization
payload: { eventId }
idempotency: cleanup_event_authorization:<eventId>
```

Enqueue after result publication or freeze failure. The handler:

1. loads an authorization in `cleanup_pending` with its required connection;
2. decrypts the event token and resolves issuing client credentials only in
   memory through the connection registry;
3. attempts one bounded, idempotent revocation through the common gateway;
4. in a finally-style transaction, clears token ciphertext and records attempt,
   outcome, and deletion timestamps; and
5. treats repeated execution after deletion as success.

Any unconfirmed revocation yields `instance_revocation_unconfirmed` but never
postpones local deletion. Dynamic application secrets remain while another
event or cleanup references that connection; configured secrets never enter
the database.

## Bounded Retry Contract

```text
TaskHandlerError = {
  code: stable code,
  retryable: boolean,
  retryAt?: timestamp
}
```

The repository changes a claimed task to `retry_pending`, clears its lease, and
sets `runAt` only while the task-specific attempt/deadline budget remains.
Otherwise it records `failed`. No task holds a transaction or Worker lease
while waiting.

| Task | Retry budget |
| --- | --- |
| mention connection GET/probe | 3 total attempts with bounded backoff |
| dynamic registration POST | no automatic retry after ambiguous transport failure |
| authorization health | bounded retries ending before deadline |
| candidate page/freeze | existing event window, never past terminal freeze decision |
| Bot publication | existing idempotent publication policy |
| authorization cleanup | one provider attempt, then mandatory ciphertext deletion |

Exact backoff constants remain Worker-owned and deterministic-clock tested.
