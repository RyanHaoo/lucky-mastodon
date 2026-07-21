# Remote Organizer Validation

This report records content-free evidence only. It must never contain instance
origins, client credentials, user tokens, callback parameters, post content,
candidate identities, organizer block data, or raw remote responses.

## Automated evidence

- Date: 2026-07-21
- Feature checkpoint: `9d6608f`
- Unit: 50 files, 521 tests passed
- PostgreSQL integration: 2 files, 28 tests passed
- Coverage: 87.26% statements, 80.07% branches, 93.88% functions, 88.05% lines
- Isolated Compose: 7 Playwright journeys passed with distinct logical Bot and
  organizer origins, production web/Worker images, PostgreSQL, and local
  protocol fakes
- Covered remote behavior: canonical actor/status binding, dynamic
  registration, S256 PKCE, event authorization, favorites/blocks, freeze/draw,
  renewal, callback replay refusal, revocation/local deletion, unsafe redirect,
  incompatible metadata, missing PKCE/scopes, denial, malformed response,
  invalid freeze authorization, and content-free log scanning
- Same-instance regression: creation, confirmation, freeze, publication,
  randomness, recovery, and cleanup remain in the same system suite

## Dependency review

The planning research compared a composed project client using
`@atproto-labs/fetch-node`, `oauth4webapi`, and larger Mastodon/Fediverse SDK
approaches. The implementation pins `@atproto-labs/fetch-node` 0.3.5 for its
socket-time guarded lookup and rebinding resistance while retaining the
project's explicit redirect, response-limit, Mastodon registration, PKCE,
identity, and lifecycle policies. The installed package declares MIT; the
lockfile and transitive Undici selection are part of dependency review.

## Live two-instance compatibility gate

Status: **pending**.

The repository has no live instance credentials or controlled remote accounts,
so the bounded Mastodon 4.3+ two-instance exercise was not run during this
implementation. Before release, follow
`specs/003-remote-organizers/quickstart.md` and record only:

- application version/source revision, date, and two Mastodon version strings;
- pass/fail for metadata, registration, PKCE, actor/status resolution,
  favorites, blocks, renewal, revocation, result publication, and the local
  regression smoke flow;
- stable content-free failure codes when a check fails.

Until this gate passes, the README roadmap and repository status must not claim
live remote-instance compatibility.
