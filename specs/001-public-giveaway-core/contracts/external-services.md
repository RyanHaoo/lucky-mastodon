# External Service Contracts: Public Giveaway Core Path

Automated tests use local controlled fakes. Production adapters map the same
project-owned contracts to real external services.

## Mastodon Same-Instance Contract

### Notification Stream Event

The Worker accepts only mention notifications that include:

- Notification identifier.
- Notification type `mention`.
- Target status identifier.
- Target status visibility.
- Target status URL or resolvable link.
- Target status author account identifier.
- Mentioned Bot account identity.

Unsupported notifications are persisted or ignored with structured reason
codes and must not create events.

### Target Post Read

The Mastodon boundary must provide the target post material needed to verify:

- Status exists and is readable by the Bot or organizer authorization.
- Status visibility is `public` or `unlisted`.
- Status directly mentions the Bot.
- Status author matches the organizer account.

### Organizer Authorization

The web OAuth boundary must provide:

- Authorized account identity.
- Access sufficient to read the target post.
- Access sufficient to list favorites for the target post.
- Access sufficient to check organizer block exclusions.

Remote organizer cases return a stable unsupported classification for this
feature.

### Favorites Collection

The Mastodon boundary must provide paginated favorite accounts for the target
post.

Rules:

- Pagination is resumable by cursor/reference.
- Accounts are normalized before entering domain rules.
- Duplicate accounts collapse to one candidate.

### Organizer Blocks

The Mastodon boundary must provide accounts blocked by the organizer or a
stable failure classification when block data cannot be checked.

Rules:

- If block exclusions cannot be checked, the event must not produce a winner.
- Muted accounts are not part of this feature.

### Status Publication

The Mastodon boundary must publish:

- Direct organizer-only creation-link reply.
- Public/unlisted event notification matching target-post visibility.
- Public/unlisted result notification under the event notification and matching
  target-post visibility.
- Reusable localized unsupported/failure feedback.

Rules:

- Publication uses stable idempotency keys.
- Known successful publications are not repeated.
- Message bodies are rendered from localization catalogs before publication.

## drand-Compatible Public Randomness Contract

### Lock Future Round

After candidate snapshot completion, the randomness boundary must select a
future round and record it before the value is available.

**Inputs**

- Candidate snapshot digest.
- Application-version draw rule label from root `package.json`.
- Event identifier.

**Output**

- Randomness provider identifier.
- Future round identifier.
- Locked time.

### Fetch Round Value

The randomness boundary must fetch the locked round value.

**Inputs**

- Provider identifier.
- Round identifier.

**Outputs**

- Round identifier.
- Randomness value.
- Received time.

**Rules**

- Temporary unavailability retries without changing the locked round.
- A recorded randomness value is immutable.

## External Fake Requirements

The `tests/fakes/external` workspace must support deterministic scenarios for:

- Supported public mention.
- Supported unlisted mention.
- Private/direct unsupported mention.
- Remote organizer unsupported classification.
- OAuth success for target post author.
- OAuth author mismatch.
- Favorite pagination with duplicate accounts.
- Organizer block exclusion.
- Candidate counts of zero, not more than winner count, and greater than winner
  count.
- Public randomness round locking and value retrieval.
- Publication success and publication failure.
- A representative external-service failure mode proving that any required
  post-creation external interaction can move the event into `failed` with a
  structured `failureCode` gracefully.

The fake service must expose health independently from scenario behavior and
must not require developer credentials or persistent volumes.
