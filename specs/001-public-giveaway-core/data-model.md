# Data Model: Public Giveaway Core Path

This model describes product data and relationships. Exact SQL names and
indexes are implementation details for `packages/db` migrations.

## Entity: Mastodon Account

Represents a same-instance Mastodon account observed by the deployment.

**Fields**

- `accountId`: Stable local identifier.
- `instanceOrigin`: Mastodon instance origin.
- `mastodonAccountId`: Instance-local account identifier.
- `acct`: Display account handle as returned by Mastodon.
- `url`: Public profile URL when available.
- `lastSeenAt`: Last time this account was observed.

**Rules**

- `instanceOrigin` plus `mastodonAccountId` is unique.
- Account records are transport data and must not contain OAuth credentials.

## Entity: Target Post

Represents the Mastodon status that directly mentions the Bot.

**Fields**

- `targetPostId`: Stable local identifier.
- `instanceOrigin`: Bot deployment Mastodon instance.
- `mastodonStatusId`: Instance-local status identifier.
- `url`: Public status URL.
- `visibility`: `public` or `unlisted` for supported events.
- `authorAccountId`: Organizer account.
- `contentSnapshot`: Minimal target-post content needed for display and
  verification.
- `observedAt`: Time the mention was first accepted.

**Rules**

- `instanceOrigin` plus `mastodonStatusId` is unique.
- The giveaway is bound only to this post, not to parent or thread context.

## Entity: Inbound Notification

Represents a Bot notification received from the Mastodon stream or future
recovery path.

**Fields**

- `notificationId`: Stable Mastodon notification identifier.
- `notificationType`: Accepted value for this feature is `mention`.
- `targetPostId`: Linked target post when accepted.
- `rawReceivedAt`: Time observed by the Worker.
- `processingState`: `accepted`, `ignored`, `failed`.
- `reasonCode`: Structured reason for ignored or failed notifications.

**Rules**

- `notificationId` is unique.
- Duplicate notifications must not create duplicate creation links or events.

## Entity: Creation Link

Represents the direct organizer-only setup link.

**Fields**

- `creationLinkId`: Stable local identifier.
- `targetPostId`: Target post this link can create an event for.
- `organizerAccountId`: Required organizer account.
- `tokenDigest`: Digest of the one-time token.
- `expiresAt`: Creation link expiration time.
- `usedAt`: Time the link was consumed, if any.
- `deliveryNotificationId`: Bot publication record for the direct setup reply.

**Rules**

- Raw link tokens are never stored.
- A link is valid only before `expiresAt`, before `usedAt`, and for the target
  post author.
- A target post may have only one confirmed giveaway even if multiple creation
  links were attempted.

## Entity: Web Session

Represents the browser login state after Mastodon authorization.

**Fields**

- `sessionId`: Server-side session identifier.
- `organizerAccountId`: Authorized same-instance organizer account.
- `createdAt`: Session creation time.
- `expiresAt`: Session expiration time.
- `lastSeenAt`: Last use time.

**Rules**

- Browser cookies hold only a session reference, not Mastodon access tokens.
- Session authorization does not grant event-scoped API access by itself.

## Entity: Event Authorization

Represents the encrypted Mastodon credential for one created giveaway.

**Fields**

- `authorizationId`: Stable local identifier.
- `eventId`: Owning public giveaway.
- `organizerAccountId`: Account that granted authorization.
- `scopeSet`: Granted access needed to verify identity, read target post,
  collect favorites, and apply block exclusions.
- `encryptedCredential`: Encrypted credential envelope.
- `createdAt`: Authorization creation time.
- `revokedAt`: Revocation/deletion marker when applicable.

**Rules**

- Authorization is event-scoped and must not be reused across giveaways.
- Authorization is created only by the successful confirmation operation that
  creates the owning giveaway.
- OAuth callback handling before confirmation must not create an event
  authorization record.
- Plaintext credentials must not appear in tasks, logs, URLs, or public pages.

## Entity: Public Giveaway

Represents the active or completed giveaway.

**Fields**

- `eventId`: Stable local identifier.
- `publicId`: Non-secret public details identifier.
- `targetPostId`: Target post anchor.
- `organizerAccountId`: Target post author.
- `title`: Organizer title or localized default marker.
- `deadlineAt`: Deadline stored in UTC.
- `displayTimezone`: Organizer-selected timezone for display.
- `winnerCount`: Integer from 1 through 20.
- `eligibilityRule`: Fixed value `favorite_only` for this feature.
- `state`: Lifecycle state.
- `failureCode`: Structured failure reason when `state` is `failed`; otherwise
  absent.
- `createdAt`, `updatedAt`: Audit timestamps.
- `latestEventNotificationId`: Bot event publication record.
- `resultNotificationId`: Bot result publication record when published.

**State Transitions**

```text
active
  -> freezing
  -> awaiting_randomness
  -> drawn
  -> result_published
```

Terminal alternative:

```text
active/freezing/awaiting_randomness/drawn -> failed
```

**Rules**

- At most one event may be confirmed per target post.
- Creation-link and OAuth state exist before the event and are not event
  lifecycle states.
- Deadline must be at least five minutes after validation time.
- Every transition to `failed` records a structured `failureCode` suitable for
  localized public status without exposing external-service internals.
- Editing and cancellation are not available in this feature.

## Entity: Candidate Snapshot

Represents the immutable frozen candidate set for one event.

**Fields**

- `snapshotId`: Stable local identifier.
- `eventId`: Owning giveaway.
- `collectionStartedAt`: Time the collection pass began.
- `collectionCompletedAt`: Time the collection pass completed.
- `candidateCount`: Frozen candidate count.
- `snapshotDigest`: Digest of canonical candidate material.
- `drawRuleVersion`: Application version from root `package.json` used to label
  candidate ordering and winner selection rules.
- `status`: `complete` or `failed`.
- `failureCode`: Structured failure reason when applicable.

**Rules**

- Candidate lists are not public before snapshot completion.
- Candidate count above 5,000 fails the event without drawing.
- A completed snapshot is immutable.

## Entity: Candidate

Represents one eligible account in a completed snapshot.

**Fields**

- `snapshotId`: Owning snapshot.
- `accountId`: Candidate account.
- `canonicalPosition`: Deterministic position in the snapshot and public
  result-page order used for drawing.
- `canonicalMaterial`: Stable account material included in the ordered digest.
- `displayAcct`: Immutable account handle captured with the candidate for
  public display after later account renames.

**Rules**

- `snapshotId` plus `accountId` is unique.
- Public result pages display candidates by ascending `canonicalPosition`.
- Blocked organizer accounts are excluded before candidate rows are finalized.

## Entity: Randomness Record

Represents public randomness used for the draw.

**Fields**

- `randomnessId`: Stable local identifier.
- `eventId`: Owning giveaway.
- `required`: Whether randomness was required.
- `round`: Public randomness round when required.
- `value`: Public randomness value when available.
- `lockedAt`: Time the future round was selected.
- `receivedAt`: Time the value was recorded.
- `status`: `not_required`, `locked`, `available`, `retry_pending`, `failed`.

**Rules**

- Randomness is locked only after candidate snapshot completion.
- Zero-candidate and everyone-wins results record `not_required`.
- Once a value is recorded, it must not be replaced.

## Entity: Winner Result

Represents the determined giveaway outcome.

**Fields**

- `resultId`: Stable local identifier.
- `eventId`: Owning giveaway.
- `snapshotId`: Candidate snapshot used.
- `randomnessId`: Randomness record, if any.
- `outcome`: `no_winner`, `everyone_wins`, or `selected_winners`.
- `winnerCount`: Number of winners produced.
- `determinedAt`: Time result was fixed.

**Rules**

- Once determined, the result must not be redrawn.
- Notification retry does not change the result.

## Entity: Winner

Represents one winning account for a result.

**Fields**

- `resultId`: Owning result.
- `accountId`: Winning account.
- `winnerPosition`: Deterministic winner order.

**Rules**

- Winners must be members of the frozen candidate snapshot unless the outcome
  is `no_winner`.
- `resultId` plus `accountId` is unique.

## Entity: Bot Publication

Represents one attempted or completed Mastodon status publication.

**Fields**

- `publicationId`: Stable local identifier.
- `eventId`: Related event when applicable.
- `kind`: `creation_link`, `event_notification`, `result_notification`,
  `unsupported_feedback`, or `failure_feedback`.
- `visibility`: Intended Mastodon visibility.
- `recipientAccountId`: Direct recipient when applicable.
- `replyToStatusId`: Target status being replied to.
- `messageKey`: Localization key used to render the message.
- `idempotencyKey`: Stable publication key.
- `mastodonStatusId`: Published status identifier when successful.
- `mastodonStatusUrl`: Canonical published status URL when successful; public
  result links use this stored URL and never synthesize one from an ID.
- `state`: `pending`, `published`, `retry_pending`, `failed`.
- `attemptCount`: Number of attempts.
- `lastErrorCode`: Structured last error.

**Rules**

- `idempotencyKey` is unique.
- Repeated publication attempts must not publish duplicate statuses when a
  previous success is known.

## Entity: Durable Task

Represents asynchronous work owned by the Worker.

**Fields**

- `taskId`: Stable local identifier.
- `taskType`: Worker task kind.
- `idempotencyKey`: Stable key per logical task.
- `payloadRef`: Minimal reference to durable state, not sensitive data.
- `runAt`: Earliest execution time.
- `state`: `pending`, `claimed`, `succeeded`, `retry_pending`, `failed`.
- `attemptCount`: Attempt counter.
- `leaseOwner`, `leaseExpiresAt`: Worker claim data.
- `lastErrorCode`: Structured error summary.

**Rules**

- Task payloads must reference encrypted credentials indirectly.
- Expired leases may be reclaimed.
- Duplicate tasks with the same idempotency key must collapse to one logical
  task.

## Read Projection: Public Event Timeline

Represents the public, read-only chronology composed from persisted event,
snapshot, result, publication, target-post, and account records. It is a query
projection, not a second source of lifecycle truth.

**Entry Kinds**

- `event-start`: Complete event information captured at creation.
- `event-update`: One saved event edition from a future editing feature; this
  MVP does not create this entry kind.
- `ongoing`: Sole current stage before freezing starts.
- `drawing`: Sole current stage from freeze start until result generation.
- `frozen`: Completed immutable candidate snapshot and its ordered candidates.
- `result`: Determined outcome, winners, rule label, and randomness material.
- `published`: Published-result toot reference and completion timestamp.
- `failed`: Structured terminal failure with public-safe localized detail.
- `canceled`: Terminal record reserved for a future cancellation feature; this
  MVP does not create this entry kind.

**Rules**

- Entries are ordered chronologically and expose stable timestamps.
- `event-start` is always first. Any `event-update` entries follow it in edition
  order.
- An event that has not reached a result exposes exactly one final current or
  terminal entry: `ongoing`, `drawing`, `failed`, or future `canceled`.
- A normal completed event exposes only `event-start`, optional
  `event-update`, `frozen`, `result`, and `published`.
- `frozen` is the only entry that exposes candidate identities, candidate
  count, canonical order, and snapshot digest.
- `result` exposes winners and randomness but does not duplicate candidate
  rows.
- `published` exposes the result-toot URL and confirms lifecycle completion.
- Active and drawing projections do not expose live or incomplete candidate
  identities or counts.
- Authorization, creation-link, session, task, lease, and private organizer
  data never enter this projection.
