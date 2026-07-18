# Worker Task Contracts: Public Giveaway Core Path

The Worker owns these task contracts. Payloads contain stable references to
durable records and structured codes, not plaintext authorization material.

## Common Task Envelope

**Fields**

- `taskId`
- `taskType`
- `idempotencyKey`
- `runAt`
- `attemptCount`
- `payload`

**Rules**

- `idempotencyKey` identifies the logical work item.
- Handlers must be safe to retry.
- Handlers must use persisted event state to decide whether work is still
  applicable.

## Task: Process Mention Notification

**Type**: `process_mention_notification`

**Payload**

- `notificationId`

**Success**

- Accepts supported public/unlisted direct Bot mentions.
- Persists target post and organizer identity.
- Creates or finds the one-time creation link.
- Enqueues `publish_creation_link`.

**Unsupported**

- Private, direct, remote-organizer, or otherwise unsupported mentions enqueue
  reusable localized unsupported feedback where a Bot reply is appropriate.

## Task: Publish Creation Link

**Type**: `publish_creation_link`

**Payload**

- `creationLinkId`

**Success**

- Publishes one direct organizer-only Bot reply containing the one-time link.
- Records the resulting Bot publication.

**Failure**

- Publication failure records a failed publication attempt without creating an
  event or another creation link; retry policy is deferred from this feature.

## Task: Publish Event Notification

**Type**: `publish_event_notification`

**Payload**

- `eventId`

**Success**

- Publishes the localized public/unlisted event notification with public
  details link, matching the target post's visibility.
- Records the latest event notification reference.

**Failure**

- Required publication failure moves the created event to `failed` with a
  structured `failureCode`.

## Task: Close Public Giveaway

**Type**: `close_public_giveaway`

**Payload**

- `eventId`

**Success**

- Moves an active event into freezing if the deadline has passed.
- Enqueues `freeze_favorite_candidates`.

**No-op**

- Events that are no longer active are not reclosed.

## Task: Freeze Favorite Candidates

**Type**: `freeze_favorite_candidates`

**Payload**

- `eventId`
- `cursorRef` when resuming a collection page

**Success**

- Performs one favorite collection pass.
- Applies organizer block exclusions.
- Stores immutable candidate rows.
- Computes candidate count and snapshot digest.
- Fails the event if more than 5,000 candidates would be included.
- Determines no-winner or everyone-wins results when randomness is not needed.
- Locks future public randomness and enqueues `wait_public_randomness` when
  candidates exceed winners.

**Failure**

- Target-post access, authorization, favorite collection, block exclusion, or
  persistence failure moves the event to `failed` with a structured
  `failureCode`.

## Task: Wait Public Randomness

**Type**: `wait_public_randomness`

**Payload**

- `eventId`
- `randomnessId`

**Success**

- Records the locked public randomness value.
- Determines winners with the versioned selection rule.
- Enqueues `publish_result_notification`.

**Failure**

- Required randomness failure moves the event to `failed` with a structured
  `failureCode` without changing the snapshot or locked round.

## Task: Publish Result Notification

**Type**: `publish_result_notification`

**Payload**

- `eventId`
- `resultId`

**Success**

- Publishes the localized result notification under the event notification,
  matching the target post's visibility.
- Marks the event result as published.

**Failure**

- Required publication failure moves the event to `failed` with a structured
  `failureCode` and does not redraw winners or change the snapshot or
  randomness.

## Task: Publish Unsupported Feedback

**Type**: `publish_unsupported_feedback`

**Payload**

- `feedbackCode`
- `targetPostRef`
- `organizerAccountRef`

**Success**

- Publishes localized feedback through the reusable Bot feedback pattern.

**Rules**

- Feedback codes are stable domain/application codes.
- Message text comes from Worker localization catalogs.
