# Web Contracts

## Creation Page

The protected creation page continues to expose only:

- immutable target snapshot, organizer presentation, supported visibility, and
  existing manual/optional-assisted confirmation state;
- localized stable setup, authorization, compatibility, identity, and recovery
  outcomes;
- no instance selector, domain input, target-post URL input, client credential,
  access token, callback parameter, or remote response body.

A valid remote creation link is already bound to one canonical actor URI,
canonical status URI, home origin, organizer Account, target post, and remote
application registration.

## Setup Start

```http
GET /api/auth/mastodon/start?creationToken=<protected-token>&locale=<locale>
```

Processing order:

1. digest and validate the creation link and expiry;
2. load target, organizer, canonical URIs, home origin, and exact registration;
3. reject a currently operator-blocked origin before remote contact;
4. verify that target/actor/registration origins and callback URI still match;
5. generate fresh state, PKCE verifier/challenge, and browser nonce;
6. store the purpose-bound attempt in expiring web memory;
7. set the attempt cookie and redirect to the bound authorization endpoint.

Cookie:

```text
name: lucky_mastodon_oauth_attempt
value: opaque random nonce
HttpOnly: true
Secure: true when APP_ORIGIN is HTTPS
SameSite: Lax
Path: /api/auth/mastodon/callback
Max-Age: 600 seconds
```

The memory store keeps only a digest of the cookie nonce. Starting a new
attempt may replace the browser's prior attempt cookie but cannot consume or
complete a different creation/renewal link.

## Shared OAuth Callback

```http
GET /api/auth/mastodon/callback?state=<state>&code=<code>
GET /api/auth/mastodon/callback?state=<state>&error=<provider-code>
```

The callback:

1. requires and consumes one unexpired state plus matching attempt cookie;
2. clears the attempt cookie on every result;
3. derives purpose, link, origin, registration, actor, status, and locale only
   from server-held attempt state;
4. handles provider denial without token exchange;
5. exchanges a code only on the bound token endpoint with the bound client and
   PKCE verifier;
6. requires the complete scope set;
7. verifies the exact canonical actor URI and stable home-local account ID;
8. for setup, resolves and validates the exact canonical target status on the
   home instance before issuing the organizer web session and pending grant;
9. for renewal, revalidates event/link/origin/block/deadline and atomically
   replaces the credential once;
10. attempts immediate revocation of a newly issued token that fails any
    post-exchange validation, then discards it regardless of revocation result.

The callback never accepts an origin, registration ID, link ID, actor, status,
purpose, locale path, or redirect path from query parameters.

## Setup Success and Confirmation

Successful setup creates the existing opaque organizer web session and an
expiring pending grant keyed by its session reference. The pending grant adds
the exact home origin, remote registration, canonical actor/status URIs, and
resolved home-local IDs to the existing link/account bindings.

Before the first valid confirmation creates an event, web:

- rechecks link, session, pending grant, target, organizer, origin,
  registration, and current operator block status;
- re-reads the authoritative home-local target status with the pending token;
- requires exact status URI, actor URI, account ID, and supported visibility;
- runs the existing manual/assisted form validation;
- passes encrypted credential inputs and exact remote bindings into the
  repository confirmation transaction.

If the operator blocked the origin after link delivery, confirmation stops and
the pending token is revoked/discarded. A confirmed event is not retroactively
blocked.

Committed confirmation retry behavior is unchanged: a valid used link and
matching organizer session return the stored event even without a pending
grant, never replace authorization, and never recontact the remote instance.

## Renewal Entry and Start

The localized direct Bot message links to:

```text
/{locale}/renew/{protected-token}
```

The page validates the digest, expiry, unused state, event state, organizer,
origin, registration, deadline, and operator block. It displays only localized
event-bound explanation and a continue action.

The continue action starts OAuth through:

```http
GET /api/auth/mastodon/renew?renewalToken=<protected-token>&locale=<locale>
```

It creates the same browser-bound attempt with `purpose=renewal`. The browser is
sent to the original bound origin and registration. It cannot select or type an
instance.

Successful callback atomically consumes the renewal link and replaces only:

- encrypted user token;
- sorted granted scopes;
- `replacedAt` timestamp;
- active credential state.

It does not change event, target, organizer, origin, registration, deadline,
candidate snapshot, result, or publication state. Repeated callback, used link,
expired link, blocked origin, wrong actor, wrong origin, or changed home-local
account ID leaves the existing authorization unchanged.

## Stable Web Result Codes

```text
invalid_link
invalid_state
browser_binding_mismatch
oauth_denied
oauth_exchange_failed
insufficient_scope
author_mismatch
target_mismatch
target_unavailable
remote_origin_blocked
remote_origin_invalid
remote_destination_unsafe
remote_redirect_rejected
remote_instance_incompatible
remote_instance_unreachable
remote_rate_limited
remote_response_invalid
renewal_not_available
renewal_expired
renewal_already_used
renewal_failed
```

Codes map to predefined `zh-CN` catalog messages. Client-visible results may
include only code, recoverable/restart guidance, and safe route context. They
must not include the remote origin when doing so would reveal protected event
context, complete provider errors, endpoint URLs, scopes beyond the documented
required set, callback data, credentials, or response content.

## Accessibility and Recovery

- Authorization-required, blocked, incompatible, expired, wrong-account,
  target-mismatch, and retry states use headings and programmatically
  associated descriptions.
- Continue/restart actions are real links or buttons with localized accessible
  names and visible focus.
- Failure messages do not rely on color and identify whether restarting from a
  new supported mention is required.
- The renewal page exposes no public event management controls and remains
  operable at the supported mobile viewport.
- Browser back/reload after consumed state never repeats token exchange; it
  returns localized invalid/restart guidance.

