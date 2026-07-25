# Mastodon Gateway Contract: Engagement Collection

## Authorization

New and renewed event authorizations require:

```text
read:accounts
read:blocks
read:statuses
```

`read:search` remains resolution-only when an exact target representation is
not already bound. Do not request `read:favourites` for new/renewed grants; it
protects the organizer's own favourites collection, not status
`favourited_by`. Existing grants containing the extra scope remain valid.

All reads use the event's opaque authoritative `instanceConnectionId`.
Callers never select a local/remote mode or route by comparing origins.

## Favorite Accounts

```http
GET /api/v1/statuses/<status-id>/favourited_by?limit=80[&max_id=<cursor>]
```

Return:

```text
accounts: NormalizedMastodonAccount[]
nextCursor: opaque non-empty max_id | null
```

Accept a cursor only from one same-origin Link URL with `rel="next"` and one
non-empty `max_id`. Never derive or numerically parse Mastodon IDs.

## Boost Accounts

```http
GET /api/v1/statuses/<status-id>/reblogged_by?limit=80[&max_id=<cursor>]
```

Return the same account-page contract and use the same response, Link, origin,
timeout, identity, and size guards as favorites.

## Direct Reply Accounts

```http
GET /api/v1/statuses/<status-id>/context
```

Parse descendants internally and return only:

```text
accounts: NormalizedMastodonAccount[]
asyncRefresh:
  pending: boolean
  retryAfter: safe duration/timestamp | null
saturated: boolean
```

An account is included for a descendant only when:

```text
descendant.in_reply_to_id === <status-id>
descendant.visibility === public | unlisted
```

Replies to descendants, private replies, direct replies, missing-parent
statuses, and malformed statuses do not qualify. Repeated statuses/authors may
appear in the adapter result; global Account persistence supplies final
deduplication.

The adapter must not return reply body, content warning, media, attachment,
poll, per-status URL, or interaction evidence. Apply an explicit decoded-body
limit of 64 MiB and a 30-second request timeout. Timeout is recoverable;
crossing the decoded-size limit is a permanent safe failure.

Context is unpaginated. A response carrying `Mastodon-Async-Refresh` is not a
completed source and its accounts must not be persisted. The Worker defers
until at least the safe retry boundary and refetches.

After refresh is settled, a response with 4,096 descendants sets
`saturated=true`. It is an incomplete source and its accounts must not be
persisted, even if parent, visibility, identity, or exclusion filtering would
leave 4,095 or fewer eligible accounts.

## Normalized Account Identity

Every source account returns:

```text
mastodonAccountId: non-empty connection-scoped string
canonicalActorUri: optional absolute HTTPS ActivityPub actor URI
acct: fully qualified username@webfinger-domain
url: optional absolute profile URL
```

Repositories match canonical URI first, otherwise exact
`(instanceConnectionId, mastodonAccountId)`. A representation conflict is
permanent and fails the whole freeze.

The configured Bot is normalized through the same contract at Worker startup.
Its representations on configured and event connections bind to one global
Account before a new event is confirmed.

## Failure Classification

Recoverable definite reads:

```text
network/reset
timeout
HTTP 408, 425, 429
HTTP 5xx
pending async context refresh
```

These retain the exact source cursor and enter existing `organizer_freeze`
recovery. Honor a safe `Retry-After` lower bound.

Permanent outcomes:

```text
authentication or permission failure
target missing/unavailable
unsupported/incompatible endpoint
reply-context saturation
unsafe origin or redirect
oversized or invalid response
identity conflict
```

Any permanent selected-source failure fails the whole snapshot. No successful
subset becomes drawable.

Errors expose only stable codes, retryability, and safe timing. They never
expose raw bodies, reply content, complete URLs, credentials, blocks, or
provider exceptions.
