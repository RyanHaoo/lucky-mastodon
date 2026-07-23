# Quickstart: Validate the Unified Mastodon Organizer Lifecycle

This guide validates one organizer lifecycle across the configured Bot origin
and another compatible Mastodon origin. The `003-remote-organizers` directory
name is historical; test expectations must not expose local/remote product
modes.

## Prerequisites

- Node.js 24 and the repository dependencies installed with `npm install`.
- Docker available for PostgreSQL integration and isolated Compose tests.
- The pinned browser installed once with `npm run test:browser:install`.
- No developer `.env`, live Mastodon, live drand, or model service is contacted
  by automated validation.

## Gate 0 — Design consistency

Review these artifacts as one decision set:

- [spec.md](spec.md)
- [research.md](research.md)
- [data-model.md](data-model.md)
- [contracts/](contracts/)
- [plan.md](plan.md)
- [tasks.md](tasks.md)

Required outcomes:

- No organizer lifecycle is defined by `local`, `remote`, Bot-origin equality,
  or a nullable OAuth registration.
- Canonical URI preference and the origin-scoped numeric-ID fallback agree in
  the specification, model, contracts, and tasks.
- Every creation link, event authorization, and renewal link has a non-null
  instance connection.
- Authorization health uses one configurable pre-deadline lead time, defaults
  to T-24, and is scheduled by web for Worker execution.
- Migration strategy is a fresh baseline with local/staging reset, not data
  conversion or backfill.
- Gate 5 was separately authorized and completed on 2026-07-23.

Run the Speckit requirements checklist and non-destructive cross-artifact
analysis before the Gate 0 documentation commit.

## Gate 1 — Identity and connection foundation

Write the unit and PostgreSQL integration tests first. They must prove:

1. canonical actor/status URI matching;
2. `(connection, Mastodon ID)` fallback when a URI is absent;
3. later URI attachment without changing internal identity;
4. canonical and representation collision refusal under concurrency;
5. one normalized connection per instance origin;
6. configured credentials remain environment-owned while dynamic credentials
   remain encrypted;
7. bare `acct` is qualified with `/api/v2/instance` WebFinger `domain`;
8. startup rejects a blocklist containing the configured Bot origin.

Run:

```powershell
npm test
npm run test:integration
npm run typecheck
npm run db:migrations:check
```

Expected: all affected package tests and typechecks pass, with no secret or
origin-specific mode exposed through business interfaces.

## Gate 2 — Ingestion and creation OAuth

Run the same Worker and web contract cases with:

- organizer origin equal to the Bot origin;
- organizer origin different from the Bot origin.

For both placements, verify mention ingestion creates one connection-bound
link, OAuth verifies the exact organizer, authoritative target revalidation
succeeds, and the confirmation UI displays a fully qualified handle.
Creation with the persisted target representation and every renewal must omit
`read:search`. The missing-representation fallback must add it, and the
configured fake application must reject an attempt to exceed its registered
scope ceiling.

Negative cases must include wrong account, same username on another origin,
missing canonical URI with valid representation fallback, exact target
mismatch, swapped callback, browser-binding mismatch, replay, expiry, denial,
insufficient scope, blocked origin, unsafe redirect, and incompatible instance.
The configured-origin case must reproduce the former callback mismatch
regression.

Run:

```powershell
npm test
npm run test:integration
npm run precommit
```

Expected: origin placement changes only provider/transport composition; product
results and stable failures remain identical.

## Gate 3 — Event lifecycle and fresh migration baseline

Verify through unit and PostgreSQL tests:

1. every qualifying event receives exactly one authorization-health task at
   the configured pre-deadline lead time (T-24 by default);
2. invalid credentials create at most one renewal link;
3. renewal verifies the bound global account and representation and replaces
   credentials atomically at most once;
4. freeze verifies the authoritative organizer/target, reads favorites and
   organizer blocks on the event connection, excludes by internal account ID,
   and freezes canonical-or-fallback material;
5. newly blocking an origin prevents setup/renewal but does not interrupt an
   existing-token freeze;
6. completion and freeze failure attempt revocation then delete local
   ciphertext even when revocation is unconfirmed;
7. migrations `0000`–`0003` and old Drizzle snapshots are replaced by one
   generated baseline, with no compatibility/backfill migration.

Run:

```powershell
npm test
npm run test:integration
npm run precommit
npm run db:migrations:check
```

Expected: all lifecycle tests pass for both organizer-origin placements and no
transitional nullable mode field remains.

## Gate 4 — Isolated system proof

Validate both Compose configurations before starting the isolated system:

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet
npm run test:all
```

The production-container E2E suite must prove:

- creation and confirmation on both origin placements;
- fully qualified handles;
- invalid authorization at the configured pre-deadline check, renewal, wrong
  account, replay, and successful freeze after renewal;
- favorite collection, organizer block exclusion, frozen candidates, draw,
  Bot publication, and credential cleanup;
- blocked, unsafe, unreachable, incompatible, and malformed instance stopping
  paths;
- URI-missing fallback and later URI attachment;
- no secret, callback value, target content, candidate identity, or block data
  in diagnostics and artifacts.

Run a final static review:

```powershell
rg -n "OrganizerInstanceClassification|classifyOrganizerInstance|isRemoteScenario|isRemote|oauthRegistrationId.*null|null.*oauthRegistrationId" apps packages tests
```

Expected: results are absent from business and fake classification code. A
transport filename or historical test fixture may retain the word `remote`
only when it describes guarded network mechanics, never organizer behavior.

Review `doc/init/prd.md`, `doc/init/spec.md`, `doc/init/tech.md`,
`doc/testing.md`, `doc/operations/compose.md`, validation evidence, README, and
affected AGENTS guides. At the Gate 4 checkpoint, README described the
automated implementation while the separately authorized live gate was still
outstanding.

## Gate 5 — Live staging evidence (complete)

Gate 5 began only after separate explicit authorization from the user. The
following procedure was completed on 2026-07-23:

After that authorization, the operator procedure is:

1. Resolve and display the exact staging Compose project, database, current
   revision, and intended replacement revision before any mutation.
2. Confirm the approved reset target is staging only, then deploy matched web
   and Worker images from one revision.
3. With controlled accounts, verify one organizer on the Bot origin and one on
   another origin can create and complete an event.
4. Invalidate one event token, complete renewal, and verify successful freeze.
5. Confirm qualified handles, result publication, revocation attempt, and
   ciphertext cleanup.
6. Record only version, revision, timestamps, pass/fail, and stable content-free
   failure codes in the validation report.
7. After the user confirmed success, update validation status and README
   roadmap state, then create the Gate 5 documentation commit.

The content-free evidence is recorded in
`doc/validation/remote-organizers.md`. The staging exercise passed creation on
both origin placements and invalid-token renewal through freeze, result
publication, revocation attempt, and ciphertext cleanup.

Never record account names, tokens, OAuth parameters, post content, candidate
identities, organizer blocks, client credentials, or provider response bodies.
