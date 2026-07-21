# Data Model: Remote Organizer Support

## Design Rules

- Canonical ActivityPub actor and status URIs are global identity keys.
- Mastodon numeric/string IDs are representations scoped to the API origin
  that issued them.
- The configured Bot-origin status ID remains available for Bot replies; the
  home-origin status ID is used for event reads.
- Remote OAuth application credentials are shared only across flows for the
  same normalized origin, callback URI, scope set, and registration version.
- A user access token is attached to exactly one event, encrypted at rest, and
  deleted after one bounded remote revocation attempt.
- Raw OAuth state, PKCE verifiers, authorization codes, browser nonces, and
  pre-confirmation user tokens are transient web-process values, not database
  entities.

## Persistent Entities

### Account

Extend the existing `accounts` entity without changing existing foreign-key
identity.

| Field | Type | Rules |
| --- | --- | --- |
| `accountId` | UUID | Existing primary key |
| `instanceOrigin` | text | Existing first/legacy Mastodon representation origin; no longer a global identity key |
| `mastodonAccountId` | text | Existing first/legacy origin-scoped representation ID; no longer used alone for authorization or candidate equivalence |
| `canonicalActorUri` | nullable text | New; absolute HTTPS ActivityPub actor URI; unique when present; required for every newly accepted remote organizer and candidate observation |
| `homeInstanceOrigin` | nullable text | New; normalized origin derived from `canonicalActorUri`; immutable once linked to a creation or event |
| `homeMastodonAccountId` | nullable text | New; ID returned by the home instance after exact authorized resolution; immutable for a bound organizer identity once set |
| `acct` | text | Display/WebFinger address; not an identity key |
| `url` | nullable text | Human-facing profile URL; not an identity key |
| `lastSeenAt` | timestamp | Existing observation timestamp |

Indexes and constraints:

- preserve the existing unique `(instanceOrigin, mastodonAccountId)` index for
  legacy/source representation deduplication;
- add a partial unique index on `canonicalActorUri IS NOT NULL`;
- add a partial unique index on `(homeInstanceOrigin,
  homeMastodonAccountId)` when both are non-null;
- require `homeInstanceOrigin` to equal the normalized origin of
  `canonicalActorUri` in repository validation;
- never overwrite a non-null home account ID with a different value.

Migration leaves `canonicalActorUri` nullable for legacy records because the
stored HTML profile URL is not guaranteed to be the ActivityPub actor URI.
Existing same-instance events remain readable. New ingestion populates the
canonical URI, and an authoritative same-instance or remote read may safely
fill the home fields.

### Target Post

Extend `target_posts` while preserving the Bot-local reply representation.

| Field | Type | Rules |
| --- | --- | --- |
| `targetPostId` | UUID | Existing primary key |
| `instanceOrigin` | text | Existing Bot/source API origin |
| `mastodonStatusId` | text | Existing Bot-local status ID used for Bot replies |
| `canonicalStatusUri` | nullable text | New global ActivityPub status URI; unique when present; required for remote creation |
| `homeInstanceOrigin` | nullable text | New normalized origin shared by canonical status and author actor URIs |
| `homeMastodonStatusId` | nullable text | New home-local REST ID resolved after OAuth; immutable once an event is created |
| `url` | text | Human-facing canonical status URL |
| `visibility` | enum | Existing `public` or `unlisted` |
| `authorAccountId` | UUID | Existing FK to Account; actor URI must match authoritative status author |
| source snapshot fields | existing | Complete immutable Bot-observed content, warning, and publication timestamp |

Indexes and constraints:

- preserve existing `(instanceOrigin, mastodonStatusId)` uniqueness for the Bot
  representation;
- add a partial unique index on `canonicalStatusUri IS NOT NULL` as the remote
  creation/event idempotency boundary;
- require canonical status and actor URIs to share `homeInstanceOrigin`;
- refuse a different home-local status ID after one is committed.

### Remote OAuth Registration

New table `remote_oauth_registrations`.

| Field | Type | Rules |
| --- | --- | --- |
| `registrationId` | UUID | Primary key |
| `registrationKey` | text | Unique digest of normalized origin, exact callback URI, sorted scope set, and registration version |
| `instanceOrigin` | text | Normalized HTTPS origin; no IP literal or non-default port |
| `redirectUri` | text | Exact application callback URI registered remotely |
| `scopeSet` | text[] | Sorted unique required scopes |
| `registrationVersion` | text | Project-owned version for intentional client-name/scope/callback changes |
| `clientId` | text | Remote confidential client identifier; server-only |
| `encryptedClientSecret` | text | Existing AES-256-GCM credential-envelope JSON |
| `status` | enum | `active` or `invalid` |
| `createdAt` | timestamp | Successful registration time |
| `lastValidatedAt` | nullable timestamp | Last successful use/validation |
| `invalidatedAt` | nullable timestamp | Set after a stable invalid-client result |
| `lastFailureCode` | nullable text | Content-free stable code only |

An invalid row is retained for existing event cleanup and diagnostics. A new
registration version/key is created for later setup; existing creation links
and event authorizations never silently switch registrations.

### Creation Link

Extend `creation_links`.

| Field | Type | Rules |
| --- | --- | --- |
| existing fields | existing | Existing one-link-per-target, protected token, expiry, usage, and delivery behavior |
| `oauthRegistrationId` | nullable UUID | FK to `remote_oauth_registrations`; required when the target's home origin differs from the Bot origin |

The creation link's target and organizer rows supply canonical status/actor
URIs and home origin. The registration supplies the exact client credentials
and callback contract. All four bindings are checked before setup start,
callback completion, target resolution, and confirmation.

### Event Authorization

Extend `event_authorizations`.

| Field | Type | Rules |
| --- | --- | --- |
| `authorizationId` | UUID | Existing primary key |
| `eventId` | UUID | Existing unique FK; one authorization per event |
| `organizerAccountId` | UUID | Existing FK; canonical actor binding |
| `instanceOrigin` | text | New exact issuing API origin |
| `oauthRegistrationId` | nullable UUID | New FK; required for remote authorization, null for configured Bot-origin authorization |
| `scopeSet` | text[] | Existing sorted granted scopes; must contain all required scopes |
| `encryptedCredential` | nullable text | Existing encrypted user token; nullable only after cleanup |
| `credentialState` | enum | `active`, `cleanup_pending`, or `deleted` |
| `createdAt` | timestamp | Existing issuance/first persistence time |
| `replacedAt` | nullable timestamp | Last successful one-time renewal replacement |
| `revocationAttemptedAt` | nullable timestamp | Set exactly once by cleanup |
| `revocationOutcomeCode` | nullable text | Stable content-free success/failure code |
| `credentialDeletedAt` | nullable timestamp | Set in the same cleanup transaction that clears ciphertext |

Constraints:

- remote authorization origin must equal the referenced registration and event
  target home origin;
- organizer must equal the event organizer and target author;
- `active` requires ciphertext and no deletion timestamp;
- `deleted` requires null ciphertext, attempt and deletion timestamps, and an
  outcome code;
- cleanup never stores a plaintext token or includes it in a task payload.

### Authorization Renewal Link

New table `authorization_renewal_links`.

| Field | Type | Rules |
| --- | --- | --- |
| `renewalLinkId` | UUID | Primary key |
| `eventId` | UUID | Unique FK; at most one renewal link per event |
| `organizerAccountId` | UUID | Must equal event organizer |
| `oauthRegistrationId` | nullable UUID | Exact issuing registration for remote events |
| `tokenDigest` | text | Unique digest of one-time public secret |
| `encryptedToken` | text | Encrypted copy used only for the direct Bot publication |
| `expiresAt` | timestamp | No later than event deadline; invalid at equality |
| `usedAt` | nullable timestamp | Set atomically with credential replacement |
| `deliveryPublicationId` | nullable UUID | Existing Bot publication FK pattern |
| `createdAt` | timestamp | Creation time |

An operator block prevents creation or use of a renewal link but does not
invalidate the event's existing authorization.

### Candidate Observation and Exclusion

Use Account `canonicalActorUri` as the identity and canonical draw material for
new snapshots.

- `candidate_observations` continues to reference the canonical Account row and
  deduplicates `(snapshotId, accountId)`.
- Replace the candidate exclusion comparison key with
  `(snapshotId, canonicalActorUri)`; favorite and block responses from the same
  issuing origin can have different local representations over time, but exact
  actor URI equality remains stable for the snapshot.
- Candidate `canonicalMaterial` becomes the canonical actor URI for new
  snapshots. The draw-rule version must be incremented because ordering/hash
  material changes.
- Legacy completed snapshots retain their stored canonical material and draw
  version unchanged.

### Remote Compatibility Outcome

This is a structured result, not a secret-bearing response table. Stable codes
may appear in `inbound_notifications.reasonCode`, registration failure state,
task failures, and localized UI/Bot mapping.

```text
RemoteCompatibilityOutcome =
  | compatible
  | blocked_origin
  | invalid_origin
  | unsafe_destination
  | cross_origin_redirect
  | metadata_unavailable
  | incompatible_metadata
  | pkce_unsupported
  | required_scope_unsupported
  | registration_failed
  | authoritative_identity_mismatch
  | authoritative_status_unavailable
  | remote_timeout
  | remote_rate_limited
  | remote_denied
  | invalid_remote_response
```

No outcome stores target content, raw URLs containing query values, OAuth
parameters, credentials, response bodies, or provider exceptions.

## Transient Entities

### Remote Authorization Attempt

Web-process memory only:

| Field | Rules |
| --- | --- |
| `state` | 256-bit random, one-time, 10-minute TTL |
| `browserNonceDigest` | Must match the HttpOnly callback cookie |
| `codeVerifier` | Fresh PKCE verifier; never logged or sent before token exchange |
| `purpose` | `setup` or `renewal` |
| link identity | Exact creation or renewal link ID and protected token context |
| canonical bindings | Actor URI, status URI, home origin, registration ID |
| `locale` | Supported locale only |
| `expiresAt` | Attempt expiration |

Consumption deletes the attempt before external exchange. Restart loses the
attempt and returns localized restart guidance.

### Pending Setup Grant

Web-process memory only, keyed by the existing opaque web-session reference:

- creation link ID;
- organizer Account ID and canonical actor URI;
- target canonical status URI and resolved home-local status ID;
- exact origin and registration ID;
- user token and granted scopes;
- 30-minute expiry.

Confirmation consumes the grant only after repository validation and encrypts
the token inside event creation. A committed retry returns the existing event
without requiring or replacing the grant.

## Relationships

```text
Account 1 ──< TargetPost
TargetPost 1 ── 1 CreationLink
RemoteOAuthRegistration 1 ──< CreationLink
TargetPost 1 ── 0..1 PublicGiveaway
PublicGiveaway 1 ── 1 EventAuthorization
RemoteOAuthRegistration 1 ──< EventAuthorization
PublicGiveaway 1 ── 0..1 AuthorizationRenewalLink
PublicGiveaway 1 ── 1 CandidateSnapshot ──< CandidateObservation >── 1 Account
```

## State Transitions

### Remote Registration

```text
absent -> active -> invalid
          |
          +-> reused by bound creation links/events

invalid -> new registration row under a new registration key/version
```

### Setup Authorization

```text
link ready
  -> attempt started
  -> callback consumed
  -> identity/status verified
  -> pending grant
  -> event + encrypted authorization committed

Any failure -> revoke newly issued token when available -> localized recovery
```

### Event Authorization and Renewal

```text
active
  -> health check valid -> active
  -> health check invalid -> renewal link issued
  -> renewal callback valid -> active (credential replaced once)
  -> freeze validation invalid -> cleanup_pending
  -> event completed -> cleanup_pending
  -> one remote revoke attempt -> deleted
```

### Renewal Link

```text
created -> delivered -> used
                  \-> expired

blocked origin prevents creation or use; it does not change event state.
```

## Transaction Boundaries

1. **Remote mention acceptance**: upsert canonical organizer/target bindings,
   bind the selected registration, record the notification, create at most one
   creation link, and enqueue at most one link publication.
2. **Confirmation**: lock creation link and target, recheck canonical/home
   bindings, create one event and one encrypted authorization, consume the link,
   schedule close/publication and optional T-24 health tasks, and return the
   existing event on committed retry.
3. **Renewal**: lock renewal link and event authorization, recheck event,
   organizer, origin, registration, actor, scopes, deadline, and block status;
   replace ciphertext once and mark the link used.
4. **Cleanup**: after the external revocation attempt, lock authorization,
   clear ciphertext, record attempt/outcome/deletion timestamps, and make
   repeated cleanup execution a no-op.
5. **Candidate page**: upsert canonical actor URIs, observations, exclusions,
   next cursor, and continuation/finalization task idempotently; actor URI
   uniqueness prevents duplicate candidacy.

## Migration and Compatibility

- Add nullable canonical URI/home-ID fields first; do not invent actor/status
  URIs from legacy HTML URLs.
- Populate new fields on fresh observations and authoritative reads.
- Preserve all existing same-instance target/account representation columns and
  completed draw material.
- Make `event_authorizations.encrypted_credential` nullable only together with
  the new credential-state checks; backfill existing rows as `active` when
  ciphertext exists and as `deleted` only when already safely absent.
- Add new publication kind(s), registration/credential enums, tables, partial
  indexes, and foreign keys in one numbered Drizzle migration with generated
  metadata.
- Existing active same-instance events use configured Bot client credentials
  and null `oauthRegistrationId`; their behavior remains valid.
- Migration tests must cover rollback-safe failure, legacy row readability,
  uniqueness, state checks, and no plaintext credential transformation.
