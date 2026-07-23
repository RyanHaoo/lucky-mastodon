# Feature Specification: Unified Mastodon Organizer Lifecycle

**Feature Branch**: `[003-remote-organizers]` (historical identifier)

**Created**: 2026-07-21

**Revised**: 2026-07-23

**Status**: Implemented and staging-validated

**Input**: Support organizers on any eligible Mastodon instance without exposing
or preserving a local-versus-remote product mode.

## Clarifications

### Session 2026-07-21

- Any safe, compatible public Mastodon instance is eligible by default;
  operators may block specific instances.
- Cross-origin redirects never change the authoritative instance. Every
  normalized HTTPS origin is a separate instance, and instance-domain changes
  are unsupported for an existing setup or event.
- Blocking an instance prevents new setup and renewal while confirmed events
  may finish with their existing authorization.

### Session 2026-07-22

- The user and business workflows do not distinguish organizers by whether
  their instance also hosts the Bot. The configured Bot origin is an
  infrastructure concern only.
- Local and staging data may be reset and the migration history squashed. No
  backward-compatible schema, data backfill, or legacy-mode adapter is required
  for this unpublished MVP.
- The configured Bot origin uses hoster-provided OAuth application credentials
  behind the same opaque instance-connection interface used by every event.
  Other origins use dynamically registered OAuth applications.
- Every organizer and candidate is displayed with a fully qualified federated
  handle using the WebFinger domain reported by the relevant Mastodon instance.
- A deployment whose configured Bot origin appears in the instance blocklist is
  invalid and must fail startup.
- Canonical actor and status URIs are preferred global identifiers. When an
  eligible Mastodon response omits one, the scoped pair of normalized instance
  origin and Mastodon numeric ID is the permitted fallback. A bare numeric ID is
  never a global identity.

### Session 2026-07-23

- Configured-origin creation requests only the base event scopes when the
  target representation is known; `read:search` remains resolution-only.
- Separately authorized staging validation passed for configured-origin and
  other-origin creation plus invalid-token renewal through freeze, result
  publication, revocation attempt, and credential deletion.

## User Scenarios and Testing *(mandatory)*

### User Story 1 - Authorize the Target-Post Author (Priority: P1)

An organizer publishes a supported post that mentions the Bot, follows the
private setup link, and authorizes on the instance authoritative for that post.
The organizer reaches one confirmation experience regardless of where the Bot
is hosted.

**Why this priority**: Proving the author and target before event creation is
the trust boundary for every later giveaway operation.

**Independent Test**: Run the same creation contract with an organizer origin
equal to and different from the Bot origin. Both reach confirmation; a different
account, origin, target, or callback attempt is refused.

**Acceptance Scenarios**:

1. **Given** an eligible organizer directly mentions the Bot in a public or
   unlisted target post, **When** the mention is processed, **Then** the Bot
   sends that author one direct setup reply containing a creation link already
   bound to the organizer, target post, and authoritative instance connection.
2. **Given** a valid creation link, **When** authorization begins, **Then** the
   organizer is sent to the bound instance without entering an instance domain
   or target-post URL.
3. **Given** the target-post author grants the required access, **When** the
   callback is verified, **Then** the authoritative account and status
   representations are recorded and the existing confirmation experience is
   shown.
4. **Given** another account, another instance, another target, or a callback
   from another browser attempt, **When** the callback returns, **Then** no event
   or event credential is stored and localized recovery guidance is shown.
5. **Given** the Bot origin and organizer origin are the same for one case and
   different for another, **When** otherwise identical setup journeys run,
   **Then** their business results and failure codes are identical.

---

### User Story 2 - Complete a Giveaway (Priority: P2)

A verified organizer confirms the existing public or unlisted, favorite-only
giveaway. At the deadline, the system uses the event's bound instance connection
to revalidate the target, collect favorites and organizer blocks, freeze
candidates, draw once, publish through the Bot, and remove the event credential.

**Why this priority**: Authorization is useful only if the giveaway completes
without weakening candidate integrity, privacy, or reproducibility.

**Independent Test**: Confirm equivalent events on two organizer origins, add
eligible favorites and an organizer-blocked account, advance both deadlines,
and verify equivalent frozen snapshots, results, publications, and credential
cleanup.

**Acceptance Scenarios**:

1. **Given** a verified organizer and valid settings, **When** confirmation is
   submitted, **Then** exactly one event is created for the authoritative target
   and the event retains a non-null opaque instance-connection binding.
2. **Given** an event reaches its deadline, **When** freeze begins, **Then**
   status validation, favorites, and organizer blocks are read through the same
   event authorization and authoritative instance connection.
3. **Given** a person is observed through more than one Mastodon
   representation, **When** candidates and exclusions are normalized, **Then**
   the person receives at most one candidacy and an organizer block excludes
   that same global account.
4. **Given** a frozen candidate list, **When** the result is determined or
   publication is retried, **Then** the list is unchanged and the result is
   never redrawn.
5. **Given** completion or freeze failure, **When** cleanup runs, **Then**
   revocation is attempted against the issuing instance and encrypted token
   material is deleted even if revocation cannot be confirmed.

---

### User Story 3 - Renew Event Authorization (Priority: P3)

An organizer receives an event-bound warning when scheduled validation finds an
invalid event authorization and may replace it once before freeze on the same
bound instance.

**Why this priority**: Every event token can expire or be revoked; reliability
must not depend on whether the organizer happens to share the Bot's origin.

**Independent Test**: For both organizer-origin placements, invalidate the
token, run the configured pre-deadline check (T-24 by default), renew as the
bound organizer, reject wrong-account and replay attempts, and complete freeze
with the replacement token.

**Acceptance Scenarios**:

1. **Given** an event was confirmed at least the configured authorization-check
   lead time before its deadline, **When** its scheduled validation finds
   invalid access, **Then** at most one direct warning with an event-bound,
   one-time renewal link is published.
2. **Given** a valid renewal link, **When** the bound organizer authorizes on
   the event's bound instance, **Then** the credential is replaced atomically
   without changing event, organizer, target, deadline, or candidate state.
3. **Given** a different account, connection, browser attempt, expired link, or
   replay, **When** renewal returns, **Then** the existing credential is not
   replaced.
4. **Given** authorization is invalid when freeze starts and was not renewed,
   **When** validation fails, **Then** the event follows the existing visible
   freeze-failure path and produces no winner.

---

### User Story 4 - Stop Safely on Unsupported Instances (Priority: P4)

An organizer on an unsafe, blocked, unreachable, incompatible, or
identity-inconsistent instance receives a localized stopping point rather than
a broken redirect, partial event, or misleading success state.

**Why this priority**: Federation is an external security and compatibility
boundary, so failure behavior must remain explicit and fail closed.

**Independent Test**: Drive blocked, unsafe-destination, incompatible,
unreachable, malformed, denied, identity-mismatch, and cross-origin redirect
cases through setup and renewal and verify no partial mutation or secret leak.

**Acceptance Scenarios**:

1. **Given** setup or renewal targets a blocked, unreachable, or incompatible
   instance, **When** the attempt is evaluated, **Then** it stops with localized
   recovery guidance and no event is created or falsely renewed.
2. **Given** an origin resolves to an unsafe destination or redirects across
   origins, **When** a server request is attempted, **Then** no credential is
   sent and no privileged request reaches that destination.
3. **Given** an already-confirmed event's origin is newly blocklisted, **When**
   freeze begins, **Then** the existing authorization may still be used subject
   to destination-safety, compatibility, and normal failure rules; new setup
   and renewal remain prohibited.

## Edge Cases

- Same-named accounts on different instances are distinct until canonical
  actor identity proves otherwise. Neither may authorize the other's link.
- Equal numeric account or status IDs from different instance connections are
  unrelated. Fallback identity always includes normalized origin and entity
  type.
- A later canonical URI may attach to an existing origin-scoped representation
  without changing the internal entity ID. A canonical URI or representation
  that is already bound to another entity fails closed and is never rebound.
- A canonical URI can join multiple instance representations of the same actor
  or target. Confirmation still requires the representation resolved through
  the event's bound authoritative connection.
- Instance origins normalize hostname case, trailing dot, and the implicit
  HTTPS port consistently. Custom ports, credentials, fragments, IP literals,
  unsafe addresses, and cross-origin redirects are rejected.
- If an organizer migrates or the authoritative origin changes, the new origin
  is a different instance. Existing links and authorizations do not transfer;
  the organizer starts from a new mention.
- If a target is deleted, becomes private/direct, changes author, or cannot be
  resolved authoritatively before confirmation, no event is created.
- Cross-instance target resolution prefers canonical status URI, then exact
  status URL. Numeric-ID fallback is accepted only on the same bound connection.
- A callback copied across browser sessions, purposes, creation links, renewal
  links, connections, or events cannot complete another attempt.
- Candidate accounts may belong to any Mastodon instance. Display handles are
  qualified even when an API returns a bare local `acct` value.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST support the same public/unlisted,
  favorite-only giveaway lifecycle for an organizer on any eligible Mastodon
  instance, including the instance configured for the Bot.
- **FR-002**: Product, domain, web-flow, and Worker business contracts MUST NOT
  classify organizers or events as local or remote, branch on equality with the
  Bot origin, or infer behavior from a nullable OAuth-registration field.
- **FR-003**: Every creation link, OAuth attempt, event authorization, renewal
  link, and event MUST bind to a non-null opaque instance connection before it
  can advance.
- **FR-004**: The system MUST determine the authoritative instance from trusted
  federated actor/status metadata or exact target URL data and MUST NOT accept a
  browser-supplied origin as authority.
- **FR-005**: The configured Bot origin MUST be represented by the same
  connection abstraction as other origins. Its hoster-provided client
  credentials and trusted transport selection MUST remain private to the lower
  infrastructure layer.
- **FR-006**: Eligible non-configured origins MUST use a guarded connection and
  reusable dynamically registered OAuth application without exposing its
  provisioning kind to business code.
- **FR-007**: The system MUST prefer canonical actor URI for account identity
  and canonical status URI for target identity when supplied by a supported
  response.
- **FR-008**: When a canonical URI is absent, the system MUST use an
  entity-typed fallback containing normalized instance origin and Mastodon
  numeric ID. It MUST NOT compare or persist a bare numeric ID as global
  identity.
- **FR-009**: Accounts and target posts MUST have stable internal identities and
  MAY have multiple instance-scoped Mastodon representations. Canonical and
  representation bindings MUST be concurrency-safe and MUST reject rebinding.
- **FR-010**: A canonical URI learned later MUST attach to the matching existing
  representation without changing the internal account or target-post ID.
- **FR-011**: Every stored and displayed Mastodon handle MUST be fully qualified
  as `username@domain`. If an instance returns a bare `acct`, the system MUST
  append the instance's reported WebFinger domain, not the Bot host.
- **FR-012**: Authorization MUST verify that the returned account is the bound
  target author by canonical URI when available, otherwise by the account
  representation on the bound instance connection.
- **FR-013**: Before confirmation, the system MUST resolve and revalidate the
  exact authoritative target, author, and supported visibility through the
  bound connection. It MUST read a known connection-scoped status
  representation directly and request `read:search` only when that
  representation is absent and exact URL resolution is required. Renewal MUST
  NOT request `read:search`. It MUST NOT substitute a stale federated copy.
- **FR-014**: The first valid confirmation MUST atomically create one event,
  consume its creation link, retain the event credential, and schedule required
  work. Concurrent or recovered confirmation MUST return the same event.
- **FR-015**: Publication limits, candidate observations, organizer exclusions,
  and draw input MUST use stable global account identity. Draw material MUST use
  canonical actor URI when present and otherwise the deterministic
  `mastodon-account:<origin>:<id>` fallback.
- **FR-016**: Configurable pre-deadline authorization validation (T-24 by
  default), at-most-once renewal, freeze-time validation, target reads,
  favorites, organizer blocks, revocation, and local credential deletion MUST
  follow one connection-bound lifecycle for every event.
- **FR-017**: Scheduled authorization validation MUST exist exactly once for
  each event confirmed at least the configured lead time before its deadline.
  The lead time MUST default to 24 hours. Events confirmed later proceed
  directly to normal freeze-time validation.
- **FR-018**: A newly blocked origin MUST reject new setup and renewal but MUST
  NOT by itself stop a confirmed event from using its existing authorization.
- **FR-019**: If the configured Bot origin appears in the normalized blocklist,
  both web and Worker MUST fail startup with a stable content-free configuration
  error.
- **FR-020**: Completion and freeze failure MUST attempt issuer-bound token
  revocation and delete encrypted event credential material even when the
  issuer does not confirm revocation.
- **FR-021**: Bot notifications and publications MUST continue through the
  configured Bot account and preserve supported visibility semantics. Bot
  publication is separate from organizer-authoritative event reads.
- **FR-022**: Private/direct target posts, boost or combined eligibility,
  editing, cancellation, persistent organizer accounts, additional locales,
  non-Mastodon platforms, and origin migration of existing events remain out of
  scope.

### Privacy, Federation, and Localization Requirements

- **PFL-001**: Creation and renewal secrets, OAuth state and codes, PKCE
  verifiers, application credentials, event tokens, privileged responses, and
  organizer block data MUST NOT enter public pages, public Bot messages,
  client-visible state, fixtures, diagnostics, or logs.
- **PFL-002**: A user token or OAuth client secret MUST be presented only to the
  exact normalized instance connection that issued it. Cross-origin redirects
  MUST never receive credentials.
- **PFL-003**: Arbitrary-origin discovery and API calls MUST use HTTPS,
  socket-time DNS/address enforcement, bounded same-origin redirects, timeouts,
  response-size limits, and stable content-free failure codes.
- **PFL-004**: OAuth attempts MUST bind purpose, browser nonce, creation or
  renewal link, connection, organizer, target, locale, expiry, and one-time
  state consumption. Pre-confirmation user tokens remain ephemeral and
  encrypted event tokens remain server-only.
- **PFL-005**: Optional model assistance MUST retain its existing disclosure,
  content minimization, attempt limit, and manual fallback. Instance metadata,
  identity bindings, and authorization material MUST NOT be added to model
  input.
- **PFL-006**: All new organizer-visible and Bot-visible messages MUST resolve
  through predefined `zh-CN` localization resources.

### Reliability and Recovery Requirements

- **RR-001**: Duplicate notification delivery, alternate representations,
  repeated callbacks, concurrent confirmation, and task retries MUST NOT create
  duplicate links, events, candidates, renewal replacements, or publications.
- **RR-002**: A setup or renewal timeout, denial, malformed response,
  compatibility failure, redirect violation, or identity mismatch MUST leave no
  partial event or replacement credential.
- **RR-003**: A failure after confirmation MUST use the existing bounded retry
  and visible event-failure rules and MUST NOT switch to another instance
  representation to obtain privileged event data.
- **RR-004**: Frozen candidates and determined results MUST remain immutable
  across retries, later identity enrichment, instance outages, and publication
  recovery.
- **RR-005**: Task payloads MUST contain internal IDs only and load connection
  and credential context at execution time.
- **RR-006**: Stable diagnostic outcomes MUST be content-free and MUST NOT reveal
  origins when doing so would expose protected workflow data.

## Key Entities

- **Instance Connection**: Opaque binding to one normalized Mastodon origin and
  the infrastructure needed to authorize and call it. Provisioning kind and
  OAuth application secrets are not business fields.
- **Account**: Stable internal global identity with optional canonical actor
  URI, deterministic fallback key, fully qualified handle, and one or more
  instance-scoped account representations.
- **Account Representation**: One connection's Mastodon numeric account ID for
  an account.
- **Target Post**: Stable internal giveaway target with optional canonical
  status URI, deterministic fallback key, author, immutable source snapshots,
  and one or more instance-scoped status representations.
- **Target Post Representation**: One connection's Mastodon numeric status ID
  for a target post.
- **Creation Link**: One-time private setup capability bound to account, target,
  connection, and expiry.
- **Event Authorization**: Encrypted event-scoped user credential bound to one
  event, organizer, target, and connection, with validation, replacement,
  revocation, and deletion state.
- **Renewal Link**: At-most-once private capability created for an invalid event
  authorization and bound to the same organizer, target, connection, and event.
- **Candidate Observation**: Instance response normalized to a global account;
  frozen eligibility and exclusions reference the account rather than a local
  Mastodon ID.

## Success Criteria *(mandatory)*

- **SC-001**: The same automated creation, confirmation, renewal, freeze, draw,
  publication, and cleanup contract passes with organizer origin equal to and
  different from the Bot origin.
- **SC-002**: Automated static checks find no organizer/event business mode
  named local or remote, no `isRemote` classifier, no Bot-origin equality branch
  that changes business behavior, and no nullable-registration mode inference.
- **SC-003**: Concurrency tests prove one connection per normalized origin,
  collision-safe account/status representation upserts, later canonical-URI
  attachment, one event per target, and at-most-once renewal replacement.
- **SC-004**: Every account shown in web, Bot, and public read models uses a
  fully qualified federated handle.
- **SC-005**: Unsafe, blocked, incompatible, unreachable, malformed,
  wrong-account, wrong-target, swapped-callback, expired, replay, and revocation
  failure cases stop without partial mutation or secret leakage.
- **SC-006**: Unit, PostgreSQL integration, coverage, static, build, production
  Compose, and two-origin system gates pass from a fresh database generated by
  the squashed baseline migration.
- **SC-007**: The bounded two-controlled-account staging exercise succeeds on
  the configured Bot instance and another instance before release validation is
  marked complete.

SC-007 was satisfied by the user-confirmed, content-free Gate 5 evidence
recorded on 2026-07-23.

## Assumptions

- The Mastodon compatibility baseline exposes the OAuth, account, status,
  favorites, blocks, search, instance metadata, and revocation capabilities
  defined by the implementation contracts.
- The reported instance `domain` is the WebFinger domain used to qualify bare
  local `acct` values; API calls remain bound to the normalized connection
  origin.
- Every normalized HTTPS origin is a separate instance. Existing link and event
  authority never follows an origin change.
- This feature is still an unpublished MVP. Local and staging databases may be
  discarded, migration history may be replaced by one fresh baseline, and no
  production data conversion or backward compatibility is required.
- The `003-remote-organizers` branch and directory names remain only as
  historical identifiers and do not define product or architecture terminology.
