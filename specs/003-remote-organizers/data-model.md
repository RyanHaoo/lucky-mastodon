# Data Model: Unified Organizer Instances

## Design Rules

- Product entities do not classify an organizer as local or remote and never
  compare an event origin with the Bot origin.
- Every Mastodon API origin is represented by an opaque instance connection.
  Configured and dynamically registered OAuth clients are implementation
  details of the connection registry.
- Canonical ActivityPub actor and status URIs are preferred global identity
  keys. When an instance omits one, the stable fallback is the exact normalized
  instance origin plus that instance's Mastodon ID.
- Mastodon IDs are representation identifiers and are never globally unique.
- A canonical URI learned later attaches to the existing entity without
  changing its internal UUID. Canonical or representation rebinding fails
  closed.
- Every displayed account is stored as a fully qualified WebFinger handle.
  Presentation fields are not identity keys.
- Event user credentials are event-scoped, encrypted at rest, and deleted
  after one bounded revocation attempt.

## Persistent Entities

### Mastodon Instance Connection

Replace `remote_oauth_registrations` with
`mastodon_instance_connections`. Only the connection registry exposes these
records; business repositories use `instanceConnectionId` as an opaque value.

| Field | Type | Rules |
| --- | --- | --- |
| `instanceConnectionId` | UUID | Primary key |
| `instanceOrigin` | text | Normalized public HTTPS instance origin; never the configured API transport override |
| `credentialSource` | enum | Infrastructure-only `configured` or `dynamic` |
| `registrationKey` | text | Digest of origin, callback URI, scopes, and registration version |
| `redirectUri` | text | Exact OAuth callback URI |
| `scopeSet` | text[] | Sorted unique required scopes |
| `registrationVersion` | text | Project-owned compatibility version |
| `clientId` | nullable text | Persisted for dynamic clients; configured clients resolve it from process configuration |
| `encryptedClientSecret` | nullable text | Present only for dynamic clients |
| `status` | enum | `active`, `retired`, or `invalid` |
| `createdAt` | timestamp | Creation/provisioning time |
| `lastValidatedAt` | nullable timestamp | Last successful lower-layer validation |
| `invalidatedAt` | nullable timestamp | Stable invalid-client detection time |
| `lastFailureCode` | nullable text | Content-free stable code only |

Constraints:

- at most one active connection exists for each normalized origin;
- configured-origin rows contain no client secret and are resolved from
  `MASTODON_CLIENT_ID` and `MASTODON_CLIENT_SECRET` by the registry;
- other origins store dynamically registered credentials in encrypted form;
- replacing dynamic callback, scopes, or registration version retires the old
  connection and creates a new active one; existing events keep their bound
  connection for reads and cleanup;
- verified configured policy changes update the existing configured connection
  row in place, preserving every event and representation foreign key;
- neither application code nor task payloads inspect `credentialSource` or
  nullable credential columns to select business behavior.

### Account

`accounts` contains global product identity and presentation only.

| Field | Type | Rules |
| --- | --- | --- |
| `accountId` | UUID | Primary key |
| `canonicalActorUri` | nullable text | Absolute HTTPS ActivityPub actor URI; unique when present |
| `fallbackIdentityKey` | text | Immutable `mastodon-account:<origin>:<id>` from the first authoritative representation; unique |
| `acct` | text | Fully qualified `username@webfinger-domain` |
| `url` | nullable text | Human-facing profile URL; not an identity key |
| `createdAt` | timestamp | First observation time |
| `lastSeenAt` | timestamp | Most recent validated observation time |

The adapter preserves an already-qualified `acct`. For a bare `acct`, it
appends the `domain` returned by that API connection's `/api/v2/instance`
response. It never derives the suffix from the Bot host.

### Account Representation

`account_representations` records how one account is addressed through one
Mastodon instance.

| Field | Type | Rules |
| --- | --- | --- |
| `accountRepresentationId` | UUID | Primary key |
| `accountId` | UUID | FK to `accounts` |
| `instanceConnectionId` | UUID | FK to `mastodon_instance_connections` |
| `mastodonAccountId` | text | Non-empty ID issued by this connection |
| `observedAt` | timestamp | Last exact observation time |

Unique constraints cover `(instanceConnectionId, mastodonAccountId)` and
`(accountId, instanceConnectionId)`. Repository upsert matches canonical actor
URI first and the connection-scoped representation second. It may attach a
missing canonical URI or a new exact representation to the same account, but
never merge two existing accounts or move a representation between them.

### Target Post

`target_posts` contains the global target and immutable creation snapshot.

| Field | Type | Rules |
| --- | --- | --- |
| `targetPostId` | UUID | Primary key |
| `canonicalStatusUri` | nullable text | Absolute HTTPS ActivityPub status URI; unique when present |
| `fallbackIdentityKey` | text | Immutable `mastodon-status:<origin>:<id>` from the first authoritative representation; unique |
| `url` | text | Exact human-facing status URL used as a resolution fallback |
| `visibility` | enum | `public` or `unlisted` |
| `authorAccountId` | UUID | FK to `accounts` |
| source snapshot fields | existing | Immutable visible body, content warning, publication time, and allowed source data |
| `createdAt` | timestamp | First observation time |

### Target Post Representation

`target_post_representations` records an instance-scoped status ID.

| Field | Type | Rules |
| --- | --- | --- |
| `targetPostRepresentationId` | UUID | Primary key |
| `targetPostId` | UUID | FK to `target_posts` |
| `instanceConnectionId` | UUID | FK to `mastodon_instance_connections` |
| `mastodonStatusId` | text | Non-empty ID issued by this connection |
| `observedAt` | timestamp | Last exact observation time |

Unique constraints cover `(instanceConnectionId, mastodonStatusId)` and
`(targetPostId, instanceConnectionId)`. Resolution uses canonical status URI
first and exact status URL second. Numeric-ID fallback is accepted only when
the source observation and authoritative read use the same connection.
Otherwise an unresolved target returns a stable unsupported-instance result.

### Creation Link

`creation_links.instanceConnectionId` is a required FK. The link also binds the
organizer Account and target post UUIDs. There is no null value or origin
comparison that selects an authorization mode.

Before OAuth start and confirmation, the repository verifies that the link,
organizer representation, target representation, and active connection remain
consistent. A used-link retry returns the already committed event without
replacing credentials or contacting Mastodon again.

### Event Authorization

| Field | Type | Rules |
| --- | --- | --- |
| `authorizationId` | UUID | Primary key |
| `eventId` | UUID | Unique FK; one authorization per event |
| `organizerAccountId` | UUID | FK to the event organizer |
| `instanceConnectionId` | UUID | Required opaque issuing connection |
| `scopeSet` | text[] | Sorted granted scopes containing every required scope |
| `encryptedCredential` | nullable text | Encrypted event user token; nullable only after cleanup |
| `credentialState` | enum | `active`, `cleanup_pending`, or `deleted` |
| `createdAt` | timestamp | Initial persistence time |
| `replacedAt` | nullable timestamp | Successful one-time renewal replacement |
| `revocationAttemptedAt` | nullable timestamp | Set exactly once by cleanup |
| `revocationOutcomeCode` | nullable text | Content-free stable result |
| `credentialDeletedAt` | nullable timestamp | Atomic ciphertext deletion time |

The connection must contain the authoritative organizer and target
representations used by the event. `active` requires ciphertext; `deleted`
requires no ciphertext plus attempt, outcome, and deletion timestamps.

### Authorization Renewal Link

| Field | Type | Rules |
| --- | --- | --- |
| `renewalLinkId` | UUID | Primary key |
| `eventId` | UUID | Unique FK; at most one link per event |
| `organizerAccountId` | UUID | Must equal the event organizer |
| `instanceConnectionId` | UUID | Required; must equal the event authorization connection |
| `tokenDigest` | text | Unique digest of the one-time public secret |
| `encryptedToken` | text | Encrypted copy used only for direct Bot delivery |
| `expiresAt` | timestamp | No later than deadline; invalid at equality |
| `usedAt` | nullable timestamp | Set atomically with credential replacement |
| `deliveryPublicationId` | nullable UUID | Bot publication FK |
| `createdAt` | timestamp | Creation time |

The admission block set prevents link creation or use for any blocked origin,
including the configured origin. Startup rejects a configuration that blocks
the configured Bot origin, so that invalid state cannot occur in a running
deployment. Existing event reads, freeze, cleanup, and revocation do not
consult the admission block set.

### Candidate Observation and Exclusion

- Candidate and block observations reference `accountId` and deduplicate by
  `(snapshotId, accountId)`.
- Favorites and blocks are reconciled after both are normalized through the
  account/representation repository; `acct`, username, and bare Mastodon ID
  are never comparison keys.
- Frozen draw material is the canonical actor URI when present; otherwise it
  is `mastodon-account:<origin>:<id>` for the authoritative event connection.
- Draw material is persisted with the snapshot and cannot change if a
  canonical URI is learned later.

## Transient OAuth State

Browser-process state is not persisted in PostgreSQL. Each attempt contains a
one-time state, browser nonce digest, PKCE verifier, purpose (`setup` or
`renewal`), exact link/event IDs, organizer and target IDs, required
`instanceConnectionId`, locale, and ten-minute expiry. It may also contain the
expected canonical URIs when known, but never accepts identity or origin from
callback query parameters.

A pending setup grant binds the creation link, organizer, target, connection,
authoritative representations, granted scopes, and user token to the opaque web
session for at most 30 minutes. Confirmation consumes it only after all
repository checks pass.

## Relationships

```text
MastodonInstanceConnection 1 ──< AccountRepresentation >── 1 Account
MastodonInstanceConnection 1 ──< TargetPostRepresentation >── 1 TargetPost
Account 1 ──< TargetPost
TargetPost 1 ── 1 CreationLink >── 1 MastodonInstanceConnection
TargetPost 1 ── 0..1 PublicGiveaway
PublicGiveaway 1 ── 1 EventAuthorization >── 1 MastodonInstanceConnection
PublicGiveaway 1 ── 0..1 AuthorizationRenewalLink
PublicGiveaway 1 ── 1 CandidateSnapshot ──< CandidateObservation >── 1 Account
```

## Transaction Boundaries

1. **Mention acceptance**: resolve one connection; upsert organizer, target,
   and their Bot-observed representations; record the notification; create at
   most one connection-bound creation link; enqueue one publication.
2. **Confirmation**: lock link and target; recheck the pending grant and exact
   authoritative representations; create one event and encrypted
   authorization; consume the link; schedule close, publication, and a
   qualifying authorization-health task at the configured pre-deadline lead
   time (T-24 by default).
3. **Renewal**: lock renewal link and authorization; recheck organizer,
   connection, scopes, admission status, and deadline; replace ciphertext once
   and mark the link used atomically.
4. **Candidate page**: normalize account representations, persist observations
   and exclusions by Account UUID, update the cursor, and enqueue continuation
   or finalization idempotently.
5. **Cleanup**: after one lower-layer revocation attempt, lock authorization,
   clear ciphertext, and record outcome/deletion timestamps. Repetition is a
   no-op.

## Fresh-Baseline Migration

- Replace the feature's incremental migration history with one generated
  baseline containing the unified schema and reset migration metadata.
- Local and staging databases are reset; no backfill, legacy-column bridge, or
  local-event compatibility path is implemented.
- Foreign keys requiring an instance connection are non-null from the
  baseline.
- Migration verification must reject the removed
  `remote_oauth_registrations`, home-ID columns, nullable connection bindings,
  and legacy account/status uniqueness assumptions.
- Production deployment is outside this feature; staging reset/deployment
  requires a separately confirmed operational gate.
