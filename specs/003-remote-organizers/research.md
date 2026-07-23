# Research: Unified Mastodon Organizer Lifecycle

Research was completed on 2026-07-21 and revised through 2026-07-23 against the
current repository, upstream open-source projects, and the Mastodon
documentation linked below. The `003-remote-organizers` directory remains a
historical identifier; the resulting design has no local/remote organizer mode.

## Decision: One Business Lifecycle, Origin Differences Below the Boundary

Creation, authorization, confirmation, scheduled validation, renewal, freeze,
candidate collection, cleanup, and publication must receive an opaque instance
connection. Business code must not:

- classify an organizer or event as local or remote;
- compare an organizer origin with the Bot origin to choose behavior;
- treat a missing OAuth registration as a mode flag;
- choose identity rules, scheduling, revocation, or cleanup from connection
  provisioning details.

One event-facing Mastodon gateway resolves the connection and provides OAuth,
credential verification, exact target resolution, favorites, blocks, health
validation, and revocation. Its infrastructure composition may select trusted
configured-origin transport or guarded arbitrary-origin transport. That
selection is deliberately invisible above the adapter boundary.

The configured Bot channel remains separate. Masto.js continues to own Bot
streaming, notification ingestion, replies, and event/result publications.
Event-authoritative reads and organizer OAuth use the connection-bound gateway
even when the organizer's connection is the configured Bot origin.

**Why**: The former distinction came from implementation staging rather than a
product rule. Retaining it duplicates every workflow and lets identity,
renewal, and cleanup behavior drift according to an origin placement users do
not control or care about.

**Alternatives considered**:

- Preserve two explicit organizer modes behind shared helpers: rejected because
  mode still leaks into persistence, task scheduling, tests, and failure cases.
- Keep the configured-origin fast path in business services: rejected because
  it continues to make Bot placement observable and maintains nullable-field
  mode inference.

## Decision: Use an Opaque Instance-Connection Registry

Persist one active connection for each normalized HTTPS Mastodon origin. The
connection ID is required on creation links, OAuth attempts, event
authorizations, renewal links, target representations, and durable event work.

Connection provisioning remains private to infrastructure:

- The configured Bot origin uses hoster-provided client ID and secret. The
  database stores its connection and provisioning marker but does not duplicate
  the configured secret.
- Any other admitted origin uses Mastodon's public application-registration
  endpoint. Its reusable client ID and encrypted client secret belong to the
  connection registry.
- Rotation or reprovisioning updates infrastructure state without changing the
  connection ID referenced by business records.

Origin normalization uses HTTPS, lower-case DNS host, no trailing dot, and the
implicit default port. Credentials, query, fragment, IP literals, custom ports,
and ambiguous origin forms are invalid. Each normalized origin is a separate
instance. Cross-origin redirects and origin migration do not transfer an
existing connection, setup link, or event.

**Why**: A non-null connection removes the current overloaded meaning of a
nullable registration. It also supports one business contract while retaining
the operational difference between hoster-managed and dynamically registered
OAuth applications.

**Alternatives considered**:

- Store a registration only for dynamically provisioned origins: rejected
  because `NULL` again becomes a business mode and leaves configured-origin
  events incompletely bound.
- Store hoster-provided client secrets in PostgreSQL: rejected as unnecessary
  credential duplication.
- Register one OAuth application per event: rejected because Mastodon tokens
  are event-bound by this application, not by provider scope, and per-event
  applications create avoidable issuer clutter and secrets.

## Decision: Separate Global Entities from Instance Representations

Accounts and target posts receive stable internal IDs. Mastodon numeric IDs are
stored only in connection-scoped representation rows:

- `accounts`: internal ID, optional canonical actor URI, stable fallback key,
  fully qualified `acct`, URL, and timestamps;
- `account_representations`: account ID, connection ID, and that connection's
  Mastodon account ID;
- `target_posts`: internal ID, optional canonical status URI, stable fallback
  key, author ID, immutable source snapshots, and timestamps;
- `target_post_representations`: target-post ID, connection ID, and that
  connection's Mastodon status ID.

Canonical ActivityPub actor/status URI is the preferred global identity. The
approved fallback when a supported response omits a canonical URI is the typed
key:

```text
mastodon-account:<normalized-origin>:<mastodon-account-id>
mastodon-status:<normalized-origin>:<mastodon-status-id>
```

A numeric ID alone is never global. Entity type is included so equal account
and status IDs cannot collide. Draw material uses canonical actor URI when
available and the account fallback above otherwise.

### Concurrency-safe binding algorithm

For an observed account or status:

1. Normalize and validate the origin, numeric ID, and optional canonical URI.
2. If a canonical URI is present, find its existing global entity.
3. Find the existing representation by `(connection ID, Mastodon ID)`.
4. If both exist, require them to reference the same entity.
5. If only the canonical entity exists, attach the new representation.
6. If only the representation exists, attach the newly learned canonical URI
   only when it is unclaimed.
7. If neither exists, create the entity and representation atomically using the
   canonical or fallback identity key.
8. Reject canonical collisions, representation rebinding, and conflicting
   authorship. Never silently merge two previously distinct internal entities.

The same target may have a Bot-observed representation and an authoritative
organizer-instance representation. A trusted exact canonical/status-URL
resolution may attach the latter to the existing target. Confirmation and event
reads still use the representation on the event's bound connection.

**Why**: Mastodon REST IDs are local to the queried instance, while ActivityPub
URIs can join representations across instances. Optional canonical identifiers
preserve compatibility with otherwise eligible responses that omit `uri`
without turning local IDs into accidental global identity.

**Sources**:

- <https://docs.joinmastodon.org/entities/Account/>
- <https://docs.joinmastodon.org/entities/Status/>
- <https://www.w3.org/TR/activitystreams-core/>

**Alternatives considered**:

- Require canonical URIs and reject incomplete responses: rejected by the
  approved compatibility decision.
- Use `acct` as identity: rejected because handles can change and their domain
  is not necessarily the API/actor origin.
- Keep canonical and numeric IDs on one account/event row: rejected because one
  global entity may have more than one instance representation.
- Automatically merge global rows when a later URI collides: rejected because
  merging event, publication-limit, candidate, and audit references is a
  high-risk identity mutation. The collision must fail closed for review.

## Decision: Qualify Handles with the Reported WebFinger Domain

Mastodon account `acct` is bare for accounts local to the queried server and
qualified for remote accounts. The adapter must therefore obtain the instance
metadata `domain` and normalize presentation as follows:

1. Preserve an already-qualified `acct` after syntax validation.
2. For a bare `acct`, append the `domain` reported by `GET /api/v2/instance`.
3. Store and expose the resulting `username@domain` value everywhere.
4. Never append the Bot host, API origin, actor-URI host, or a browser-supplied
   domain as a shortcut.

The WebFinger handle domain is presentation and discovery data, not the
instance-connection origin and not an authorization identity key.

**Sources**:

- <https://docs.joinmastodon.org/entities/Account/>
- <https://docs.joinmastodon.org/entities/Instance/>
- <https://docs.joinmastodon.org/spec/webfinger/>

## Decision: Resolve Targets Canonically, Then Exactly, Then Locally

The authoritative target binding established before OAuth prefers the status's
canonical URI. After OAuth, the connection-bound event client resolves and
revalidates the target using:

1. exact canonical status URI when available;
2. exact trusted status URL when a canonical URI is unavailable;
3. the stored numeric status ID only when the observed and requested
   representations are on the same connection.

An exact cross-instance resolution must return a supported visibility, the
bound author identity, and a representation consistent with the target.
Otherwise setup stops with a stable unsupported-instance or identity-mismatch
result. The system never substitutes the Bot instance's federated copy for an
authoritative read.

**Sources**:

- <https://docs.joinmastodon.org/methods/search/>
- <https://docs.joinmastodon.org/entities/Status/>

## Decision: Compose Focused Open-Source Components

Retain Masto.js 7.12 for the configured Bot channel. Use the reviewed exact
`@atproto-labs/fetch-node` 0.3.5 package in `packages/mastodon` for guarded
requests to arbitrary admitted origins. Keep a narrow project-owned Mastodon
instance client for metadata, application registration, OAuth, credential
verification, exact status resolution, favorites, blocks, and revocation.

The same instance-client interface serves every event connection. The
configured connection may use the operator-trusted `MASTODON_API_ORIGIN` path;
other origins must use the guarded Fetch path. Do not expose this provider
selection in application workflows.

| Option | Evidence and fit | Decision |
| --- | --- | --- |
| Masto.js 7.12 | Already used and strong for Mastodon REST/streaming, but its global-Fetch HTTP layer does not provide the required socket-time arbitrary-origin enforcement | Retain for the Bot channel only |
| `@atproto-labs/fetch-node` 0.3.5 | Fetch wrapper with socket-time unicast lookup, DNS-rebinding resistance, redirect control, timeouts, and response limits on the repository's Node baseline | Pin for guarded arbitrary-origin transport |
| Megalodon 10.3 | Broad multi-server API, but duplicates Masto.js and its authorization flow does not supply the complete state/PKCE and redirect policy needed here | Reject |
| `oauth4webapi` 3.8 | Strong OAuth parsing, PKCE, and custom Fetch support, but Mastodon's proprietary application registration and the project's identity/origin rules still require a focused client | Do not add for this MVP |
| Fedify 2.3 | Strong ActivityPub/WebFinger framework, but Lucky Mastodon is a Mastodon REST client and still needs connection-local IDs for favorites and blocks | Reject |
| Direct Undici plus owned address tables | Technically capable through custom dispatchers/lookups | Retain as fallback; prefer reviewed address-policy code |

Pinning the selected pre-1.0 transport limits silent security-semantic changes.
Review its version, dependency graph, address classifier, redirect behavior, and
test vectors before any upgrade.

**Sources**:

- <https://www.npmjs.com/package/masto>
- <https://github.com/neet/masto.js>
- <https://www.npmjs.com/package/@atproto-labs/fetch-node>
- <https://github.com/bluesky-social/atproto/tree/main/packages/internal/fetch-node>
- <https://github.com/h3poteto/megalodon>
- <https://github.com/panva/oauth4webapi>
- <https://fedify.dev/>
- <https://github.com/nodejs/undici>

## Decision: Retain the Mastodon 4.3-Compatible OAuth Baseline

For dynamically provisioned connections, retrieve OAuth authorization-server
metadata through guarded transport and require same-origin authorization,
token, revocation, and proprietary application-registration endpoints,
authorization-code grant support, PKCE S256, and the required scopes. Register
one confidential application per connection and encrypt its client secret.

The configured connection uses the same event-client interface and OAuth
attempt contract, with its application credentials sourced from deployment
configuration. A fresh state and PKCE verifier/challenge are required for every
setup or renewal attempt.

The base event authorization scopes are:

```text
read:accounts read:blocks read:favourites read:statuses
```

Creation adds `read:search` only when its bound connection has no persisted
target-status representation and must resolve the exact status URL. Creation
with a known representation and every renewal use only the base set. Dynamic
applications are registered with the base set plus `read:search`; the configured
application needs only the base set for the normal ingested path. Each OAuth
attempt persists its exact required set and validates the returned grant against
that set.

Mastodon user tokens cannot be provider-restricted to one post. The application
therefore enforces event scope by binding each token to one event, organizer,
target, and connection and never exposing it as persistent account access.

**Sources**:

- <https://docs.joinmastodon.org/spec/oauth/>
- <https://docs.joinmastodon.org/methods/oauth/>
- <https://docs.joinmastodon.org/methods/apps/>
- <https://docs.joinmastodon.org/client/token/>

## Decision: Guard Arbitrary-Origin Connections at Socket Time

The guarded transport policy is:

- HTTPS DNS origins only, default port only, and no IP-literal host;
- reject any resolved A or AAAA answer that is non-unicast or special-use,
  including IPv4-mapped IPv6;
- enforce address policy inside socket lookup so the validated address is the
  address used by the connection;
- request with manual redirects and follow only a small bounded count of
  same-origin redirects through the guarded boundary again;
- never forward authorization or application credentials across origins;
- apply endpoint-specific time and response-size bounds;
- do not automatically retry non-idempotent application-registration or token
  operations.

Infrastructure egress controls remain recommended defense in depth. Production
must not expose the deterministic test origin-to-fake mapping.

**Sources**:

- <https://github.com/bluesky-social/atproto/tree/main/packages/internal/fetch-node>
- <https://nodejs.org/api/dns.html>
- <https://nodejs.org/api/net.html>
- <https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html>

## Decision: Bind OAuth Attempts and Keep Pre-Confirmation Tokens Ephemeral

Each web-owned OAuth attempt binds:

- purpose (`setup` or `renewal`);
- creation link or event-bound renewal link;
- internal organizer and target IDs;
- exact instance connection;
- locale, expiry, one-time state, PKCE verifier, and an HttpOnly SameSite=Lax
  browser-attempt cookie digest.

The callback consumes state once before exchange, uses only the bound
connection, validates scopes, verifies the returned account and target, and
attempts immediate revocation when a new token fails validation. Identity
matching uses canonical actor URI when available and otherwise the account
representation on the bound connection.

For setup, the validated token remains only in the expiring in-process pending
grant until confirmation encrypts it transactionally into the event. For
renewal, replacement occurs atomically only after every event, link, organizer,
target, connection, browser, and identity binding passes. A restart loses the
transient attempt and requires the user to authorize again.

**Alternatives considered**:

- Durable raw OAuth attempts or pending grants: rejected because they enlarge
  sensitive persistence and cleanup without improving the safe restart path.
- Stateless browser-visible state containing connection or entity bindings:
  rejected because server-owned one-time attempts provide stronger isolation
  with less exposed metadata.

## Decision: Admission Blocks Are Prospective, with Startup Validation

`MASTODON_BLOCKED_ORIGINS` is an optional comma-separated set of normalized
HTTPS origins supplied to web and Worker. Empty means open admission. Invalid,
duplicate-after-normalization, IP-literal, non-HTTPS, credential-bearing,
fragment-bearing, or non-default-port entries fail startup.

The configured Bot origin is not exempt. If it appears in the normalized block
set, configuration is contradictory and both processes fail startup with a
stable content-free error.

The admission check runs before new setup, setup authorization, confirmation,
and renewal. Confirmed events do not consult the block when using their existing
authorization for health/freeze/cleanup; destination-safety, compatibility, and
normal bounded failure rules still apply.

**Why**: A single admission policy avoids another configured-versus-other
business branch. Startup rejection makes the operator contradiction explicit
instead of producing a deployment whose Bot works but organizers on that same
instance fail unpredictably.

## Decision: Apply One Authorization Lifecycle to Every Event

Confirmation schedules exactly one `check_event_authorization` task at the
configured lead time before the deadline when the event is created with at
least that much time remaining. The lead time defaults to 24 hours. The handler
resolves the event connection and invokes the same credential verification
contract for every event. Invalid access creates at most one event-bound
renewal link and one direct Bot warning. Transient failures use the bounded
retry policy and do not masquerade as invalid credentials.

Renewal resolves the same connection, rechecks admission, verifies the bound
organizer, and atomically replaces the encrypted token at most once. Freeze
performs final credential and target validation, then reads favorites and
organizer blocks only through that event connection.

Favorite and block pages normalize observations into global accounts.
Candidate inclusion/exclusion references account ID, while the frozen
reproducibility material uses canonical actor URI or the approved deterministic
fallback. Once frozen, later URI enrichment cannot mutate the snapshot.

Completion or freeze failure enqueues one cleanup task. Cleanup calls the
issuer's idempotent revoke endpoint using the connection's exact OAuth
application credentials, then deletes encrypted user-token material in the same
bounded execution even if revocation is unconfirmed. It retains only timestamps
and a stable content-free outcome.

**Alternatives considered**:

- Validate/renew only events whose origin differs from the Bot origin: rejected
  because all event tokens have the same expiry/revocation risk.
- Skip configured-origin revocation because client credentials live in web
  configuration: rejected; the lower connection provider can expose revocation
  without exposing credentials to Worker business logic.
- Retain tokens for unlimited revocation retry: rejected because local deletion
  cannot be postponed indefinitely.
- Put tokens, origins, or credentials in task payloads: rejected; durable tasks
  carry internal IDs and reload sensitive context at execution time.

## Decision: Reset the MVP Database and Squash Migration History

Replace the existing migration chain with one generated baseline matching the
unified schema and reset Drizzle journal/snapshots. Local development and
staging databases are discarded and recreated from the baseline. Do not add:

- a data conversion from nullable registration to connection IDs;
- a backfill for old configured-origin health tasks;
- compatibility columns, legacy projections, or dual-read/dual-write logic;
- migrations that preserve the former local/remote schema distinction.

This is safe only because the project is still an unpublished MVP and the user
explicitly approved local/staging reset. Staging reset and deployment remain a
separately authorized operational gate: implementation may prepare the baseline
and instructions but must not destroy staging data implicitly.

**Why**: Migrating short-lived staging state would permanently encode the very
mode distinction being removed and substantially increase concurrency risk.

## Decision: Parameterize Tests by Origin Placement, Not Product Mode

Tests define `organizerOrigin` independently from scenario behavior. The same
business contract suite runs with organizer origin equal to and different from
the Bot origin. Scenario names describe behavior (`wrong-account`,
`authorization-invalid`, `blocked-origin`, `canonical-uri-missing`) rather than
using `local-*`, `remote-*`, or `isRemoteScenario`.

The deterministic external fake still exposes two logical Mastodon origins to
prove connection scoping, guarded transport, federation representations,
cross-origin refusal, and credential placement. This is infrastructure
coverage, not two product journeys.

Required automated evidence includes:

- unit tests for origin normalization, qualified handles, URI preference,
  numeric fallback, collision refusal, OAuth binding, health, renewal,
  collection, and cleanup;
- PostgreSQL tests for one connection per origin, concurrent representation
  upserts, later URI attachment, target uniqueness, scheduling boundaries,
  renewal atomicity, frozen candidates, and ciphertext deletion;
- web/Worker contract tests parameterized across both origin placements;
- system journeys for setup, confirmation, renewal, wrong account, replay,
  freeze, blocks, draw, publication, revocation, unsafe/incompatible origins,
  missing canonical URI, and later URI attachment;
- a static regression check prohibiting organizer/event business classifiers,
  Bot-origin behavior branches, and nullable-registration mode inference;
- production/test Compose validation and the repository's complete automated
  gate from a fresh baseline database.

Release evidence was completed as a bounded manual staging exercise with
controlled accounts on the configured Bot instance and one other compatible
instance. It records only versions, revision, timestamps, pass/fail, and stable
content-free codes—never post content, credentials, callbacks, candidates, or
block data.

**Alternatives considered**:

- Preserve separate local and remote product suites: rejected because they
  institutionalize the removed mode and double maintenance.
- Use one fake origin only: rejected because it cannot prove origin-scoped IDs,
  dynamic registration, guarded transport, or cross-origin credential refusal.
- Run live Mastodon in CI: rejected because deterministic automation must not
  contact third-party services or use live identities.
