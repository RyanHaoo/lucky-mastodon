# Web Contracts

## Creation Page

The protected creation page exposes the immutable target snapshot, fully
qualified organizer handle, supported visibility, existing confirmation form,
and localized stable outcomes. It exposes no instance selector, domain input,
target URL input, connection identifier, OAuth client credential, access token,
callback parameter, or provider response.

Every valid creation link is already bound to one organizer Account, target
post, and required `instanceConnectionId`. Canonical actor/status URIs are
included when known but are not mandatory if an exact connection-scoped
representation is available.

## Setup Start

The existing route is unchanged:

```http
GET /api/auth/mastodon/start?creationToken=<protected-token>&locale=<locale>
```

Processing order:

1. digest and validate the creation link and expiry;
2. load its organizer, target, and required opaque connection;
3. reject a currently operator-blocked connection origin;
4. validate bindings through the connection registry and instance gateway;
5. generate state, PKCE verifier/challenge, and browser nonce;
6. store the purpose-bound attempt in expiring web memory; and
7. set the attempt cookie and redirect to the connection's authorization URL.

The HttpOnly, SameSite=Lax callback cookie has a ten-minute lifetime and stores
only an opaque nonce. Memory stores its digest. Starting another attempt cannot
consume or complete a different setup or renewal link.

## Shared OAuth Callback

The existing route is unchanged:

```http
GET /api/auth/mastodon/callback?state=<state>&code=<code>
GET /api/auth/mastodon/callback?state=<state>&error=<provider-code>
```

The callback:

1. consumes one unexpired state and matching browser binding;
2. clears the cookie on every outcome;
3. derives purpose, link/event, connection, organizer, target, and locale only
   from server-held state;
4. exchanges the code with the bound gateway and requires the exact scope set
   stored with the attempt;
5. verifies organizer identity by canonical URI when available, otherwise by
   exact connection-scoped account representation;
6. for setup, resolves and validates the authoritative target by canonical URI,
   exact URL, or permitted same-connection numeric fallback;
7. for renewal, revalidates event, link, connection, admission, account, and
   deadline before atomically replacing the credential once; and
8. attempts immediate revocation when a newly issued token fails later
   validation, then discards it regardless of revocation result.

Query parameters never select an origin, connection, link, actor, status,
purpose, locale route, or redirect route.

## Setup Success and Confirmation

Successful setup creates the existing opaque organizer session and a pending
grant bound to the creation link, organizer, target, connection,
authoritative representations, scopes, and token.

Creation with a known target representation and all renewal attempts use the
base event scope set. Creation adds `read:search` only when the target
representation is absent and exact URL resolution is required. Scope selection
is server-owned and immutable after OAuth start.

Before first confirmation, web:

- rechecks link, session, grant, organizer, target, connection, and admission;
- revalidates the authoritative target through the instance gateway;
- enforces exact author identity and supported visibility;
- runs existing manual/assisted form validation; and
- passes encrypted credential input plus opaque connection and representation
  bindings to the confirmation transaction.

If admission changes before confirmation, the issued token is revoked and
discarded. Confirmation retry remains idempotent: a valid used link and matching
session return the stored event without another provider request or credential
replacement.

## Renewal Entry and Start

Existing routes remain unchanged:

```text
/{locale}/renew/{protected-token}
GET /api/auth/mastodon/renew?renewalToken=<protected-token>&locale=<locale>
```

The page validates digest, expiry, unused state, event state, organizer,
required connection, deadline, and admission. It displays only an event-bound
explanation and continue action. The user cannot select or type an instance.

Renewal creates the same browser-bound OAuth attempt with
`purpose=renewal`. Every connection follows the same verification and atomic
replacement contract. Successful renewal changes only encrypted user token,
sorted scopes, replacement timestamp, and active credential state. It never
changes event, target, organizer, connection, deadline, candidate snapshot,
result, or publication state.

Replay, expiry, wrong account, wrong connection representation, identity URI
conflict, insufficient scope, or new admission block leaves the existing
authorization unchanged.

## Stable Web Result Codes

```text
invalid_link
invalid_state
browser_binding_mismatch
oauth_denied
oauth_exchange_failed
insufficient_scope
identity_mismatch
target_mismatch
target_unavailable
instance_origin_blocked
instance_origin_invalid
instance_destination_unsafe
instance_redirect_rejected
instance_incompatible
instance_unreachable
instance_rate_limited
instance_response_invalid
instance_target_unsupported
renewal_not_available
renewal_expired
renewal_already_used
renewal_failed
```

Codes map to localized catalog entries. Client results contain only code,
recovery/restart guidance, and safe route context. They never expose protected
event origin, provider errors, endpoints, OAuth callback data, credentials,
post content, or response bodies.

## Accessibility and Recovery

- Authorization-required, blocked, incompatible, expired, wrong-account,
  target-mismatch, and retry states use headings and associated descriptions.
- Continue and restart actions are semantic links/buttons with visible focus.
- Failure meaning does not depend on color.
- The renewal page remains operable at the supported mobile viewport and
  exposes no event-management controls.
- Back/reload after state consumption never repeats exchange and returns
  localized restart guidance.
