# Unified Organizer Instance Validation

This report records content-free evidence only. It must never contain instance
origins, client credentials, user tokens, OAuth callback fragments, codes or
state, post content, candidate handles or actor URIs, organizer block data, or
raw Mastodon responses.

The filename is retained as a historical repository identifier. Current
behavior has no local/remote organizer mode.

## Automated evidence

Gate 4 automated evidence passed on 2026-07-22 for the repository state in the
Gate 4 commit containing this report (parent revision `6d521b7`):

- `npm run test:all` passed, including check-only formatting/lint verification,
  every workspace and root typecheck, production web and Worker builds, the
  fresh-baseline migration check, and production plus test-overlay Compose
  configuration validation;
- coverage passed 54 files and 645 tests with 87.21% statements, 80.61%
  branches, 94.22% functions, and 87.83% lines;
- the isolated production-image system run passed all 12 journeys for both
  organizer-origin placements and emitted content-free digest
  `9fcdbde0b25f784ec7e4ee0a46b8a9c154ce506d7b5cd5e7834395c765801b9f`;
- the removed-symbol scan found no organizer classifier, `isRemote` mode,
  nullable-registration inference, or remote business terminology in the
  scoped business modules; and
- the changed-file and generated-artifact review found no credential, callback,
  post, account, or instance data. Test fixture values remain deterministic and
  non-secret.

The required deterministic proof applies one product contract with
`organizerOrigin` set independently to `configured` and `other`. It covers:

- connection-bound creation and confirmation with fully qualified handles;
- canonical actor/status identity, connection-scoped numeric fallback, and
  later canonical-URI attachment;
- invalid T-24 authorization, one-time renewal, wrong-account refusal, and
  callback replay refusal;
- exact target validation, favorites, organizer blocks, account-ID exclusion,
  freeze, draw, Bot publication, revocation, and ciphertext cleanup;
- blocked, unsafe, incompatible, unavailable, malformed, redirect, scope, PKCE,
  and identity-inconsistent stopping paths; and
- content-free diagnostics and isolated teardown.

The previous two-mode checkpoint (`9d6608f`, 2026-07-21) passed 521 unit tests,
28 PostgreSQL integration tests, and seven Compose journeys. It is historical
evidence only and does not satisfy the unified Gate 4 acceptance run.

## Least-privilege OAuth correction

A controlled staging attempt on 2026-07-23 passed the other-origin creation
path but the configured-origin provider rejected authorization with
`invalid_scope` before consent. The unified implementation had requested
`read:search` for every attempt even though direct target lookup did not need
it, while the configured OAuth application intentionally lacked that
permission. The deterministic fake previously validated token scopes but did
not enforce the application's registered-scope ceiling during authorization,
so the overbroad request passed automated tests.

The correction binds an exact scope set to each OAuth attempt, uses the four
base event scopes for direct creation and renewal, and adds `read:search` only
when a creation attempt lacks a target representation and must resolve an exact
URL. It also adds configured-application callback/scope preflight, reconciles
configured connection metadata in place, and makes the protocol fake reject
both overbroad authorization and unauthorized search.

The first deployment audit also caught an unnecessary registration-version
advance for preserved dynamic connections. Because their registered scope
policy did not change, the final implementation retains dynamic
`instance-connection-v1` keys while advancing only the configured connection to
`instance-connection-v2`. This avoids attempting a second active connection for
an existing origin.

The complete repository gate passed on 2026-07-23:

- 670 coverage tests passed;
- the PostgreSQL reconciliation suite passed 36 tests;
- production web and Worker builds, migration verification, and production/test
  Compose validation passed; and
- all 12 isolated two-origin system journeys passed with content-free digest
  `2b511c80946cc472f7af0764b2b0db66dc1bf9172d1541a3e43b70d1b6886fdc`.

Live confirmation of the corrected configured-origin path remains pending.

## Dependency review

Planning compared a composed project client using
`@atproto-labs/fetch-node`, `oauth4webapi`, and larger Mastodon/Fediverse SDK
approaches. The implementation pins `@atproto-labs/fetch-node` 0.3.5 for
socket-time guarded lookup and rebinding resistance while retaining project-
owned redirect, response-limit, dynamic registration, PKCE, identity, and
lifecycle policy. The installed package declares MIT; the lockfile and
transitive Undici selection remain part of dependency review. Masto.js is
restricted to the Bot notification/publication channel rather than event API
work.

## Live two-origin compatibility gate

Status: **pending — not authorized by Gate 4**.

The earlier configured-origin core path completed a live staging exercise, but
the unified schema and lifecycle require a new bounded two-origin exercise.
Before release, obtain separate staging-deployment/reset authorization, resolve
and verify the exact Compose and PostgreSQL targets, then follow
`specs/003-remote-organizers/quickstart.md`.

Record only:

- application version, source revision, timestamps, and two Mastodon version
  strings;
- pass/fail for an organizer on the Bot's instance and one on another instance;
- pass/fail for metadata, connection provisioning, PKCE, actor/status
  resolution, fully qualified display, invalid-token renewal through freeze,
  favorites, blocks, revocation, credential cleanup, and result publication;
  and
- stable content-free failure codes when a check fails.

Until this gate passes, the README roadmap and repository status must not claim
completed unified live compatibility.
