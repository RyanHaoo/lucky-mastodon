# Remote Mastodon Contract

## Boundary

`packages/mastodon` exposes a narrow remote-instance client consumed by web and
Worker. It owns URL/origin normalization, guarded transport, Mastodon request
and response DTO validation, pagination links, and stable error
classification. It does not own browser sessions, OAuth attempt state,
creation/event policy, durable scheduling, localized messages, or database
transactions.

Masto.js remains the configured Bot-origin client. The remote client uses
`@atproto-labs/fetch-node` through an injectable Fetch-shaped boundary and does
not mutate global Fetch or the global Undici dispatcher.

## Origin Policy

A production remote origin is accepted only when all conditions hold:

- absolute `https:` URL;
- no username, password, query, or fragment;
- hostname, not an IPv4/IPv6 literal;
- default HTTPS port only;
- normalized through the platform URL parser, including lowercased IDNA ASCII
  hostname, removed trailing dot, and omitted default port;
- not present in the parsed operator block set for admission operations;
- every OS-resolved A and AAAA answer is public unicast;
- canonical actor URI, canonical status URI, OAuth metadata issuer/endpoints,
  and API requests remain on the same normalized origin.

The network guard rejects loopback, private, link-local, carrier-grade NAT,
multicast, unspecified, documentation, benchmark, transition, reserved,
special-use, and IPv4-mapped unsafe IPv6 addresses. If a hostname resolves to a
mix of safe and unsafe addresses, the entire request is rejected.

The validated address must be supplied by the guarded lookup to the actual
socket connection. A separate resolve-then-fetch check is insufficient.

## Redirect Policy

Every request starts with `redirect: "manual"`.

- Accept only 301, 302, 303, 307, or 308 with one syntactically valid
  `Location` value.
- Resolve relative locations against the current request URL.
- Follow at most three redirects.
- Re-run origin and guarded-socket validation for every followed hop.
- Reject a different normalized origin, including a different port.
- Preserve method/body only as defined for the specific endpoint; OAuth,
  registration, token, revocation, and credential-bearing requests do not
  automatically follow redirects.
- Never forward `Authorization`, client credentials, access tokens, state,
  codes, or cookies to another origin.

Browser navigation inside a remote instance's login/SSO flow is outside this
server redirect loop. It cannot alter the bound origin or the server-side token
and API endpoints.

## Transport Bounds

| Endpoint class | Timeout | Maximum decoded response |
| --- | ---: | ---: |
| OAuth metadata, app registration, token, revoke | 10 seconds | 256 KiB |
| account verification, instance, status, search | 10 seconds | 1 MiB |
| favorite/block account page | 10 seconds | 4 MiB |

Reject responses exceeding the endpoint bound even when `Content-Length` is
absent or false. Do not automatically retry POST requests. GET retry decisions
belong to the owning web request or durable Worker task.

## Compatibility Probe

Request:

```http
GET /.well-known/oauth-authorization-server
Accept: application/json
```

Required validated properties:

```text
issuer == bound origin
authorization_endpoint origin == bound origin
token_endpoint origin == bound origin
revocation_endpoint origin == bound origin
app_registration_endpoint origin == bound origin
grant_types_supported includes authorization_code
code_challenge_methods_supported includes S256
scopes_supported includes every required scope
```

The endpoint paths may be the standard Mastodon paths, but the adapter never
trusts metadata to change the origin. Missing metadata or PKCE support is an
incompatible result. The supported baseline is Mastodon 4.3 or compatible.

## OAuth Application Registration

Request only after origin and metadata validation:

```http
POST /api/v1/apps
Content-Type: application/json

{
  "client_name": "Lucky Mastodon",
  "redirect_uris": ["<exact application callback URI>"],
  "scopes": "read:accounts read:blocks read:favourites read:search read:statuses",
  "website": "<application origin>"
}
```

Validate a non-empty `client_id` and `client_secret`. Other response fields are
ignored. Encrypt the secret before persistence and discard the parsed response.
Never log request/response bodies. A registration is cached by normalized
origin, callback URI, sorted scope set, and project registration version.

## Authorization Code Flow

The web application constructs the browser URL on the metadata-validated,
bound authorization endpoint with:

```text
response_type=code
client_id=<bound registration>
redirect_uri=<exact registered callback>
scope=<exact required scopes>
state=<fresh random state>
code_challenge=<S256 challenge>
code_challenge_method=S256
```

Token exchange is a form POST to the bound token endpoint containing
`grant_type=authorization_code`, code, exact redirect URI, client ID, client
secret, and PKCE verifier. Validate a non-empty bearer `access_token` and the
complete granted scope set. Refresh tokens are ignored and must not be stored.

Required scopes:

```text
read:accounts
read:statuses
read:search
read:favourites
read:blocks
```

Mastodon cannot limit a user token to one post. Lucky Mastodon enforces event
scope by attaching the encrypted token to one event and using it only through
that event's lifecycle.

## Authoritative Identity and Status Resolution

### Verify account

```http
GET /api/v1/accounts/verify_credentials
Authorization: Bearer <event-user-token>
```

Runtime-validated fields:

```text
id: non-empty string
uri: absolute HTTPS actor URI on bound origin
username: non-empty string
acct: non-empty string (presentation only)
url: optional absolute URL
```

The returned actor URI must exactly equal the creation/event-bound canonical
actor URI. After the first authoritative success, a changed home-local account
ID is an identity mismatch.

### Resolve target after OAuth

```http
GET /api/v2/search?q=<canonical-status-uri>&type=statuses&resolve=true&limit=1
Authorization: Bearer <event-user-token>
```

Require exactly one status whose:

- `uri` exactly equals the bound canonical status URI;
- `account.uri` exactly equals the bound canonical actor URI;
- `account.id` equals the verified home-local account ID;
- visibility is `public` or `unlisted` and matches the supported source
  snapshot;
- canonical URI and account actor URI remain on the bound origin.

Persist the returned home-local status ID only after all checks pass. Search
failure never falls back to the Bot instance's local status ID.

### Revalidate target

```http
GET /api/v1/statuses/<home-local-status-id>
Authorization: Bearer <event-user-token>
```

Before confirmation and freeze, require the same canonical status URI, actor
URI, home-local account ID, supported visibility, and bound origin. Content
changes do not replace the original immutable creation snapshot; an
author/visibility/identity change rejects creation or fails freeze.

## Event Reads

Favorite page:

```http
GET /api/v1/statuses/<home-local-status-id>/favourited_by?limit=80[&max_id=<cursor>]
Authorization: Bearer <event-user-token>
```

Organizer block page:

```http
GET /api/v1/blocks?limit=80[&max_id=<cursor>]
Authorization: Bearer <event-user-token>
```

Every Account requires a canonical actor URI. Deduplicate and compare favorites
and blocks by actor URI, not `acct`, username, or the page issuer's local ID.
Read the next cursor only from a same-origin `Link` URL with `rel="next"` and a
single non-empty `max_id`; reject cross-origin or malformed links.

## Health and Revocation

Authorization health uses `verify_credentials` and exact actor matching. A 401
or 403 means invalid authorization; timeout, rate limit, network failure, or 5xx
means transient remote failure and must not be interpreted as user revocation.

Revocation:

```http
POST /oauth/revoke
Content-Type: application/x-www-form-urlencoded

client_id=<issuing registration>&
client_secret=<issuing registration>&
token=<event-user-token>
```

Mastodon documents revocation as idempotent. After one bounded attempt, the
Worker records a stable outcome and deletes local ciphertext regardless of
remote acknowledgement.

## Stable Failure Codes

```text
remote_origin_invalid
remote_origin_blocked
remote_destination_unsafe
remote_cross_origin_redirect
remote_timeout
remote_network_error
remote_rate_limited
remote_denied
remote_not_found
remote_server_error
remote_response_too_large
remote_response_invalid
remote_oauth_metadata_incompatible
remote_pkce_unsupported
remote_scope_unsupported
remote_app_registration_failed
remote_oauth_exchange_failed
remote_oauth_scope_insufficient
remote_author_mismatch
remote_status_mismatch
remote_status_unavailable
remote_revocation_unconfirmed
```

Adapters return codes plus safe control metadata such as recoverability and
HTTP status class. They never return raw provider exceptions, response bodies,
credentials, callback parameters, post content, block data, or complete query
URLs to diagnostics.

