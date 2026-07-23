# Mastodon Instance Gateway Contract

The historical filename is retained, but this contract applies uniformly to
the configured Bot origin and every other supported Mastodon instance.

## Boundary

`packages/mastodon` exposes one lower-layer instance gateway resolved from an
opaque `instanceConnectionId`. Web and Worker use the same interface for:

- OAuth authorization URL creation and code exchange;
- credential verification and normalized account identity;
- exact target resolution and revalidation;
- favorites and blocks pagination;
- authorization health checks; and
- OAuth token revocation.

The gateway and connection registry own origin normalization, provisioning,
guarded transport, DTO validation, fully qualified account handles, pagination
links, and stable error classification. They do not own browser sessions,
OAuth attempt state, event policy, scheduling, localization, or transactions.

Masto.js remains limited to the Bot channel: streaming, notifications, and Bot
publications. The configured connection may use `MASTODON_API_ORIGIN`; other
connections use guarded public HTTPS transport. This composition is invisible
to callers of the gateway.

## Origin and Transport Policy

Every production connection origin must be an absolute, normalized HTTPS
origin with no credentials, query, fragment, IP-literal host, or non-default
port. Guarded transport requires all resolved A/AAAA answers to be public
unicast and supplies the validated address to the actual socket connection.
Mixed safe/unsafe results fail closed.

Reject loopback, private, link-local, carrier-grade NAT, multicast,
unspecified, documentation, benchmark, transition, reserved, special-use, and
IPv4-mapped unsafe IPv6 addresses. Admission operations additionally reject an
origin in `MASTODON_BLOCKED_ORIGINS`.

Every server request uses manual redirects. Follow at most three same-origin
HTTP redirects after revalidating the destination and socket. Credential-
bearing OAuth, registration, token, and revocation requests do not
automatically follow redirects. Never forward authorization data across an
origin boundary.

| Endpoint class | Timeout | Maximum decoded response |
| --- | ---: | ---: |
| OAuth metadata, registration, token, revoke | 10 seconds | 256 KiB |
| credential, instance, status, search | 10 seconds | 1 MiB |
| favorite/block account page | 10 seconds | 4 MiB |

GET retry decisions belong to the owning web request or Worker task. POST
requests are not automatically retried.

## Connection Provisioning

The registry ensures one active connection for a normalized origin, callback
URI, required scope set, and registration version.

- For `MASTODON_ORIGIN`, it resolves the configured client ID/secret and stores
  neither secret nor a nullable business-mode marker in PostgreSQL.
- For any other admitted origin, it validates OAuth metadata and dynamically
  registers an application. Client secrets are encrypted before persistence.
- Callers receive only `instanceConnectionId` and gateway behavior. They never
  branch on provisioning kind or compare with the Bot origin.

Dynamic compatibility requires authorization-code flow, S256 PKCE, every
resolution scope, and same-origin authorization/token/revocation/registration
endpoints. Registration uses the exact application callback URI and the
project registration version. The configured application is verified against
its exact callback and base event scopes before startup or deployment proceeds.

Base event scopes:

```text
read:accounts
read:blocks
read:favourites
read:statuses
```

Resolution additionally requires:

```text
read:search
```

OAuth attempts carry one immutable required set. Renewal and creation with a
known status representation use the base set. Creation without a representation
uses the resolution set and resolves the exact status URL before binding the
new representation. The adapter rejects partial or unknown event scope sets.

Refresh tokens are ignored. A user access token is attached to one event and
used only through that event lifecycle.

## Normalized Account

`verifyCredentials` and account-page methods return:

```text
mastodonAccountId: non-empty connection-scoped string
canonicalActorUri: optional absolute HTTPS ActivityPub actor URI
acct: fully qualified username@webfinger-domain
url: optional absolute profile URL
```

The adapter preserves a qualified Mastodon `acct`. If it is bare, the adapter
loads/caches `/api/v2/instance` for the same connection and appends its
validated `domain` value. It never appends the Bot host or API-origin host by
assumption.

Identity matching prefers exact canonical actor URI. When either side lacks a
canonical URI, it requires the exact `(instanceConnectionId,
mastodonAccountId)` representation. A conflict between URI and representation
is an identity mismatch; the repository must not merge or rebind entities.

## Target Resolution and Revalidation

After OAuth, resolve the authoritative target through the bound connection:

1. search with the canonical status URI when present;
2. otherwise search/resolve the exact stored status URL;
3. use a numeric ID directly only when the source and authoritative
   representation belong to the same connection.

The resolved status must belong to the verified organizer account, retain
supported `public` or `unlisted` visibility, and match every available
canonical URI plus its exact representation binding. Persist a newly learned
canonical URI or connection representation only after all checks pass.

Before confirmation and freeze, re-read the target by its authoritative
connection representation and enforce the same author, identity, and
visibility rules. The immutable creation snapshot is not replaced by later
content edits. If cross-instance resolution lacks both a canonical URI and an
exact resolvable URL, return `instance_target_unsupported`.

## Event Reads

The gateway paginates:

```http
GET /api/v1/statuses/<connection-status-id>/favourited_by?limit=80[&max_id=<cursor>]
GET /api/v1/blocks?limit=80[&max_id=<cursor>]
```

Normalize every account into the global account/representation repository and
deduplicate favorites and blocks by Account UUID. A missing canonical actor URI
is supported through the connection-scoped representation fallback. Accept a
next cursor only from a same-origin `Link` URL containing one non-empty
`max_id`.

## Health and Revocation

Health calls `verifyCredentials` and applies the same organizer identity
algorithm for every connection. HTTP 401/403 is invalid authorization;
timeouts, rate limits, network failures, and 5xx are transient availability
failures.

Revocation posts the issuing connection's client credentials and event token
to its bound revocation endpoint. After one bounded attempt, cleanup records a
stable result and deletes local token ciphertext regardless of acknowledgement.
Configured and dynamically registered connections follow the same contract.

## Stable Failure Codes

```text
instance_origin_invalid
instance_origin_blocked
instance_destination_unsafe
instance_cross_origin_redirect
instance_timeout
instance_network_error
instance_rate_limited
instance_denied
instance_not_found
instance_server_error
instance_response_too_large
instance_response_invalid
instance_oauth_metadata_incompatible
instance_pkce_unsupported
instance_scope_unsupported
instance_app_registration_failed
instance_oauth_exchange_failed
instance_oauth_scope_insufficient
instance_identity_mismatch
instance_target_mismatch
instance_target_unavailable
instance_target_unsupported
instance_revocation_unconfirmed
```

Gateway errors expose a stable code, retryability, and safe HTTP status class
only. They never expose raw provider exceptions, bodies, credentials, OAuth
parameters, target content, block data, or complete query URLs.
