# Research: Remote Organizer Support

Research was completed on 2026-07-21 against the current repository and the
upstream projects and Mastodon documentation linked below.

## Decision: Compose Focused Libraries Instead of Adopting One Federation SDK

Retain Masto.js 7.12 for the deployment's configured Bot instance and its
streaming connection. Add the pre-1.0 `@atproto-labs/fetch-node` package at an
exact reviewed version to `packages/mastodon` for guarded requests to arbitrary
remote origins. Build a narrow project-owned remote Mastodon adapter on that
guarded Fetch boundary for discovery, application registration, OAuth token
operations, identity/status resolution, favorites, blocks, and revocation.

Do not route arbitrary remote origins through Masto.js. Its current HTTP layer
calls global `fetch` and does not expose an injected per-request transport or
dispatcher suitable for socket-time DNS/IP enforcement. Continue using it for
the configured Bot origin, which is an operator-owned destination.

| Option | Current evidence | Fit | Decision |
| --- | --- | --- | --- |
| Masto.js | 7.12.0, MIT, published 2026-06-22; already used by the Worker | Strong typed Mastodon REST/streaming API, app registration, and revocation semantics; no clean guarded Fetch injection, PKCE token type omits `code_verifier`, and Account typing omits the official `uri` field | Retain for the trusted Bot origin; do not use as the untrusted-origin transport |
| `@atproto-labs/fetch-node` | 0.3.5, MIT/Apache-2.0 upstream, published 2026-07-07, Node 22+ | Generic Fetch wrapper with socket-time unicast lookup, DNS-rebinding resistance, explicit redirect policy, timeouts, response-size limits, and current production ownership | Select and pin the reviewed version for remote-origin transport |
| Megalodon | 10.3.0, MIT, published 2026-04-18 | Broad multi-server client with registration helpers, but current Mastodon flow lacks required state/PKCE controls and uses redirect-following Axios defaults; duplicates Masto.js | Reject |
| `oauth4webapi` | 3.8.6, MIT, published 2026-04-27 | Excellent standard OAuth parsing, PKCE, and custom Fetch support | Reject for now: Mastodon does not implement RFC 7591 registration, so the project still owns registration, origin policy, DTO validation, identity binding, and lifecycle orchestration; the existing focused client is smaller |
| Fedify | 2.3.3, MIT, published 2026-07-19 | Mature ActivityPub/WebFinger framework, signatures, discovery, and delivery | Reject: Lucky Mastodon is a Mastodon API client, not an ActivityPub server; Fedify does not provide the home-local REST IDs needed for favorites and blocks |
| `request-filtering-agent` | 3.2.1, MIT, published 2026-06-29 | Mature socket lookup protection for Node HTTP agents | Reject for this boundary because it explicitly does not support Node's built-in Fetch/Undici path used by the repository |
| Direct Undici plus project CIDR tables | Undici is the Node Fetch implementation and exposes custom dispatchers/lookups | Exact technical fit | Keep as fallback, but prefer the reviewed library so the project does not own the complete special-address classifier and dispatcher enforcement |

Pinning the selected pre-1.0 transport package limits silent security-semantic
changes. Its version, dependency graph, redirect behavior, address classifier,
and test vectors must be reviewed explicitly before upgrades.

**Sources**:

- <https://www.npmjs.com/package/masto>
- <https://github.com/neet/masto.js>
- <https://www.npmjs.com/package/@atproto-labs/fetch-node>
- <https://github.com/bluesky-social/atproto/tree/main/packages/internal/fetch-node>
- <https://github.com/h3poteto/megalodon>
- <https://github.com/panva/oauth4webapi>
- <https://fedify.dev/>
- <https://github.com/azu/request-filtering-agent>
- <https://github.com/nodejs/undici>

## Decision: Bind Global Actor and Status URIs Before OAuth

The Bot-side federated Status already carries the global ActivityPub status URI
and, on the supported Mastodon baseline, the global author actor URI. Before a
creation link is delivered, bind:

- `canonicalStatusUri = status.uri`;
- `canonicalActorUri = status.account.uri`;
- `homeInstanceOrigin = normalized HTTPS origin shared by both URIs`;
- the Bot-local notification, status, and account representations needed for
  replies and diagnostics.

Require both canonical URIs to be absolute HTTPS URLs on the same normalized
origin. Do not derive the home instance from `acct`: Mastodon can expose a
WebFinger handle domain that differs from its actor/web/API origin. Binding the
actor/API origin directly does not follow or accept a cross-origin redirect.

Do not parse a home-local numeric ID from an actor or status URI. Mastodon IDs
are local database identifiers and their URL paths are not an API contract.
Canonical actor and status URIs are the cross-instance identity keys.

After OAuth, use the user token on the already bound origin to:

1. call `GET /api/v1/accounts/verify_credentials` and require the returned
   actor URI to exactly match `canonicalActorUri`;
2. call `GET /api/v2/search` with the exact canonical status URI,
   `type=statuses`, `resolve=true`, and `limit=1`;
3. require exactly one returned status with the same status URI, the same actor
   URI, the authorized account's home-local ID, the bound origin, and a
   supported visibility;
4. persist the returned home-local status and account IDs for subsequent REST
   operations.

This post-OAuth resolution is necessary because Mastodon's exact-URL resolution
requires a user token. It still satisfies link binding: the global identifiers
are fixed before delivery, and the authoritative home instance revalidates them
before the confirmation form and before event creation.

Candidate identity uses the canonical actor URI returned on favorite and block
pages. `acct`, username, display name, and an issuing instance's local account
ID are presentation or representation data, not the cross-instance candidate
key.

**Sources**:

- <https://docs.joinmastodon.org/entities/Status/>
- <https://docs.joinmastodon.org/entities/Account/>
- <https://docs.joinmastodon.org/methods/search/>
- <https://docs.joinmastodon.org/client/public/>
- <https://docs.joinmastodon.org/admin/config/>
- <https://docs.joinmastodon.org/spec/webfinger/>
- <https://www.w3.org/TR/activitystreams-core/>

**Alternatives considered**:

- WebFinger or `@fedify/webfinger`: rejected because the Bot Status already
  supplies the actor and status URIs, and WebFinger cannot resolve the
  home-local status ID.
- Direct ActivityPub GET: rejected as the primary source because authorized
  fetch may require signatures and it still does not return Mastodon REST-local
  IDs.
- Parsing the final URI path segment as a numeric ID: rejected as an
  implementation-detail dependency.

## Decision: Require the Mastodon 4.3 OAuth Capability Baseline

Remote support requires Mastodon 4.3 or a demonstrably compatible server that
exposes the same capabilities. Before registration, request
`/.well-known/oauth-authorization-server` through the guarded transport and
require:

- issuer, authorization, token, revocation, and proprietary
  `app_registration_endpoint` values on the bound normalized origin;
- authorization-code grant support;
- PKCE `S256` support;
- all required scopes;
- no cross-origin or implicit redirect acceptance.

The remote authorization scopes are:

```text
read:accounts read:statuses read:search read:favourites read:blocks
```

`read:search` is added for exact canonical-status resolution. Continue using a
fresh state and PKCE verifier/challenge for every setup or renewal attempt.

Mastodon does not implement standard RFC 7591 Dynamic Client Registration. Use
its documented public `POST /api/v1/apps` endpoint. Register one confidential
application per normalized origin, callback URI, scope set, and application
registration version; encrypt and cache its client secret in PostgreSQL. Do not
register an application per event. The event-scoped asset is the user token,
which application code binds to one event; Mastodon scopes cannot restrict a
user token to one post.

Persist registrations after successful responses and reuse them. A lost
registration response can leave an unreachable orphan application because
Mastodon exposes no application-delete API; bounded retry may create one more
registration. Record only a stable content-free outcome and never log the
response or credentials.

**Sources**:

- <https://docs.joinmastodon.org/spec/oauth/>
- <https://docs.joinmastodon.org/methods/oauth/>
- <https://docs.joinmastodon.org/methods/apps/>
- <https://docs.joinmastodon.org/client/token/>
- <https://docs.joinmastodon.org/api/oauth-tokens/>

**Alternatives considered**:

- Operator-preconfigured client credentials per instance: rejected because it
  contradicts open-by-default remote admission and creates per-organizer
  intervention.
- One registration per event: rejected because it creates avoidable remote
  application clutter and long-lived client-secret growth.
- Supporting pre-4.3 instances without metadata or PKCE: rejected because it
  weakens discovery and authorization security while expanding the
  compatibility matrix.

## Decision: Guard Every Remote Connection at Socket Time

Create one project-owned `safeRemoteMastodonFetch` boundary in
`packages/mastodon` using `@atproto-labs/fetch-node`. Production policy is:

- HTTPS only;
- no IP-literal hosts;
- no custom ports;
- reject if any resolved A or AAAA answer is non-unicast or special-use,
  including IPv4-mapped IPv6;
- validate inside the connection lookup so the validated address is the
  address used by the socket;
- `redirect: "manual"` on every request;
- follow only a small bounded number of same-origin redirects through a
  project-owned loop that reruns the guarded fetch;
- reject cross-origin redirects and never forward authorization or client
  credentials to another origin;
- use endpoint-specific time and response-size bounds;
- do not automatically retry non-idempotent registration or token requests.

Infrastructure egress rules blocking private, link-local, and metadata networks
remain recommended defense in depth, but the baseline Compose deployment does
not depend on a cloud firewall.

**Sources**:

- <https://github.com/bluesky-social/atproto/tree/main/packages/internal/fetch-node>
- <https://nodejs.org/api/dns.html>
- <https://nodejs.org/api/net.html>
- <https://github.com/nodejs/undici>
- <https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html>

## Decision: Keep Attempts and Pre-Confirmation User Tokens Ephemeral

Extend the existing web-owned OAuth attempt and pending-grant stores rather
than persisting raw callback state, PKCE verifiers, authorization codes, or
successful pre-confirmation user tokens. Each attempt is bound in memory to:

- purpose (`setup` or `renewal`);
- creation or renewal link;
- canonical actor and status URIs;
- exact normalized origin and remote application registration;
- locale;
- an HttpOnly, SameSite=Lax browser-attempt cookie;
- expiry and one-time state consumption.

The callback requires both state and the browser-attempt cookie. It consumes
the attempt before token exchange, exchanges only at the bound origin, verifies
scopes and actor/status identity, and immediately attempts revocation when a
new token fails scope, identity, link, or purpose validation.

For setup, hold the validated user token only in the existing expiring pending
grant until confirmation atomically encrypts it into the event authorization.
For renewal, atomically consume the one-time renewal link and replace the
event's encrypted token after all bindings pass. Process restart safely loses
the transient grant and requires another authorization; it does not leave a
plaintext credential in PostgreSQL.

**Alternatives considered**:

- Durable OAuth attempts and pending grants: rejected because the single web
  container already supports a safe restart path, while persistence would
  enlarge the sensitive-data lifecycle and require cleanup migrations/tasks.
- Stateless signed OAuth state containing origin or link data: rejected because
  it exposes more binding metadata to the browser and complicates one-time
  consumption and revocation behavior.

## Decision: Operator Blocks Are Configuration and Prospective Admission

Add `MASTODON_BLOCKED_ORIGINS` as an optional comma-separated set of normalized
HTTPS origins passed to web and Worker. Empty means open admission. Invalid,
duplicate after normalization, IP-literal, non-HTTPS, credential-bearing,
fragment-bearing, or non-default-port entries fail startup with a content-free
configuration error.

The Worker refuses new remote creation for a blocked origin. Web rechecks the
block before setup authorization, confirmation, and renewal so a link issued
just before an operator change cannot create or renew an event. Confirmed
events do not consult the admission block and continue using their existing
event authorization, while all ordinary destination-safety and compatibility
checks still apply.

**Alternatives considered**:

- Database-backed administration UI: rejected because administration UI and
  dynamic operator accounts are outside the current product.
- Deny all requests from a newly blocked origin: rejected by the clarified
  prospective-block behavior for confirmed events.

## Decision: Extend the Existing Durable Task Lifecycle for Renewal and Cleanup

Schedule exactly one `check_event_authorization` task 24 hours before the
deadline when an event is created with at least 24 hours remaining. The task
verifies the token and bound actor on its issuing origin. If invalid and the
origin is not operator-blocked, create one event-bound renewal link and enqueue
one direct Bot publication. If blocked, do not issue or accept renewal; normal
freeze-time validation determines the event outcome.

Freeze always verifies authorization and the authoritative target status before
collecting favorites and blocks. Remote reads use the event's bound origin,
home-local status ID, guarded transport, and event token. Candidate and block
deduplication use actor URIs. Frozen snapshots and determined results remain
independent of later remote failures.

Completion or freeze failure enqueues one cleanup task. The task attempts the
issuing origin's idempotent `/oauth/revoke` with the exact registration that
issued the token, then clears the encrypted user credential locally in the same
bounded execution even if revocation cannot be confirmed. It retains only
timestamps and a stable content-free revocation outcome.

**Alternatives considered**:

- Marking authorization revoked without a remote call: rejected because it
  leaves a usable remote token.
- Retaining the token for unlimited revocation retry: rejected because local
  credential deletion must not be postponed indefinitely.
- Putting encrypted tokens or origins in task payloads: rejected; tasks carry
  internal IDs and load sensitive context at execution time.

## Decision: Use a Two-Instance Deterministic Fake and Bounded Live Staging

Extend the external fake to model distinct Bot and organizer Mastodon origins,
global actor/status URIs, proprietary app registration, metadata, PKCE token
exchange, exact-URL status resolution, account verification, favorites, blocks,
renewal, revocation, redirects, malformed responses, and outages.

The isolated Compose harness may inject an explicit test-only origin-to-fake
transport mapping at the adapter boundary. The production configuration parser
must not expose that bypass, and the typed local test client remains the only
scenario-control interface. Automated tests never contact live Mastodon.

Release evidence includes one bounded manual exercise with two controlled live
Mastodon accounts and synthetic posts. It records versions and stable outcome
codes, not post content, credentials, application secrets, callbacks, or block
data.

**Alternatives considered**:

- Full ActivityPub servers in CI: rejected as slow and broader than the exact
  Mastodon API compatibility contract.
- One fake origin with path prefixes: rejected because it cannot prove
  origin-scoped identity, credential placement, or cross-origin rejection.
