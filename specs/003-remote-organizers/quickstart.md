# Quickstart: Remote Organizer Support

This guide defines implementation verification. Automated Mastodon, database,
randomness, and model dependencies remain controlled local resources.

## Prerequisites

```powershell
npm install
npm run test:browser:install
```

Do not put live Mastodon client secrets, user tokens, target content, callback
parameters, or operator block data in fixtures, tracked environment files,
screenshots, logs, or reports.

## Static and Focused Verification

Run the repository gates:

```powershell
npm run typecheck
npm run build
npm run precommit
npm test
npm run test:integration
npm run test:coverage
npm run test:static
```

Focused unit coverage must prove:

- canonical actor/status URI parsing, exact equality, origin derivation, IDNA,
  hostname case, trailing-dot/default-port normalization, and rejection of
  credentials, HTTP, IP literals, custom ports, or mismatched origins;
- socket-time rejection of every private/special IPv4/IPv6 class, IPv4-mapped
  IPv6, mixed safe/unsafe DNS answers, and rebinding on a later connection;
- same-origin relative redirects, hop limits, loops, cross-origin/cross-port
  rejection, and non-forwarding of authorization/client credentials;
- endpoint timeouts and decoded response-size limits with and without
  `Content-Length`;
- Mastodon metadata validation, 4.3 capability baseline, S256, required scopes,
  exact endpoint origins, dynamic registration parsing, and secret-free errors;
- state, PKCE, attempt-cookie, purpose, link, origin, registration, actor, and
  status binding for setup and renewal;
- wrong account, same-named account, swapped cookie/state/link/purpose,
  insufficient scope, provider denial, repeated callback, expired attempt, and
  restart behavior;
- exact-URL status resolution, home-local ID persistence, target deletion,
  author/visibility/URI mismatch, and no Bot-copy fallback;
- open-by-default operator policy, normalized block parsing, invalid config,
  blocks before/after link issuance, blocked renewal, and continued confirmed
  event reads;
- canonical candidate actor deduplication and actor-based block exclusion;
- durable retry classification, task payload validation, frozen-list
  immutability, one revocation attempt, and mandatory local ciphertext deletion;
- localized web/Bot mappings and content-free diagnostics;
- setup, renewal, recovery, and error accessibility at desktop and supported
  mobile viewport.

Review the exact pinned `@atproto-labs/fetch-node` version and lockfile diff as
part of dependency review. Confirm its guarded lookup, redirect defaults,
license, Node 24 support, and transitive Undici selection before accepting an
upgrade.

## PostgreSQL Integration Verification

Integration tests use Testcontainers PostgreSQL and must cover:

1. migration of existing same-instance rows without inventing canonical URIs;
2. partial uniqueness for actor/status URIs and home-local IDs;
3. duplicate Bot notifications and alternate Bot-local status IDs converging on
   one canonical target and creation link;
4. concurrent first registration/link persistence and reuse of one encrypted
   registration row;
5. remote confirmation atomically creating one event, authorization, close
   task, publication task, and optional T-24 health task;
6. committed response-loss retry returning the same event without a pending
   grant or credential replacement;
7. one renewal link per event and concurrent/repeated callback replacing the
   credential at most once;
8. operator-blocked renewal leaving existing authorization unchanged;
9. candidate observations/exclusions deduplicating by actor URI;
10. completion/freeze failure moving authorization to cleanup, and repeated
    cleanup clearing ciphertext exactly once while preserving only stable
    outcome metadata;
11. registration invalidation creating no silent rebind for existing links or
    events;
12. migration/schema checks rejecting invalid credential-state combinations.

## Isolated Compose Verification

Validate both Compose contracts, then run the isolated system suite:

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet
npm run test:system
```

The external fake exposes distinct Bot and organizer Mastodon identities and
origins. Scenario control continues exclusively through
`createLocalTestClient`; browser/harness code adds no direct control fetches.
The test-only remote transport mapping must be absent from the production
Compose configuration and unavailable unless the isolated system-test guards
pass.

The complete E2E scenario proves:

1. a remote public/unlisted author mentions the Bot;
2. the Worker binds canonical actor/status URIs, probes compatibility,
   registers/caches an app, and publishes one direct setup link;
3. the browser authorizes on the organizer origin with state, PKCE, and matching
   attempt cookie;
4. web verifies the actor, resolves the exact status, and shows the existing
   manual/assisted confirmation without instance or URL input;
5. confirmation creates one event and origin-bound authorization;
6. favorites and organizer blocks come only from the organizer origin;
7. the Worker freezes once, draws once, publishes through the Bot origin, and
   exposes the existing public reproducibility data;
8. cleanup attempts remote revocation and removes local ciphertext.

Additional controlled system scenarios prove:

- a same-named wrong-origin account and swapped callback create no event or
  durable user token;
- duplicate/alternate Bot-local representations create one link/event;
- blocked, unsafe DNS, cross-origin redirect, incompatible metadata, denied,
  malformed, timeout, and unavailable origins stop safely with localized
  feedback;
- an invalid token at T-24 creates one renewal link, matching renewal succeeds,
  and wrong/blocked/repeated renewal does not replace authorization;
- blocking an instance after event confirmation prevents renewal but does not
  stop existing-token freeze work;
- outage before freeze follows bounded visible failure, while outage after
  freezing neither changes candidates nor redraws;
- failed revocation still deletes local ciphertext and emits no secret.

Compose healthchecks remain process-liveness checks and never contact either
Mastodon fake.

## Interactive Full-Flow Inspection

Start the long-lived system only through the documented yielded persistent
session:

```powershell
npm run dev:system
```

Wait for `DEV_SYSTEM_READY`, record the printed project/web/artifacts markers,
prepare the remote-organizer scenario through the existing command protocol,
and inspect the printed web URL with bounded browser probes. Confirm:

- the organizer is never asked for a domain or post URL;
- the authorization hostname is the bound organizer origin;
- loading, errors, restart guidance, and renewal are localized and accessible;
- no public page exposes active candidates, instance block data, or secrets;
- the completed page matches an equivalent same-instance event.

Send `stop`, wait for `DEV_SYSTEM_STOPPED`, and use only the exact printed
Compose project for documented fallback cleanup if required.

## Bounded Live Mastodon Compatibility Exercise

This is a manual release activity, not CI. Use two controlled test accounts on
distinct Mastodon 4.3+ instances and synthetic public/unlisted posts. Do not use
real user content.

Record only:

- Lucky Mastodon application version/source revision;
- both Mastodon version strings and test date;
- pass/fail for metadata, registration, PKCE authorization, actor/status
  resolution, favorites, blocks, renewal, revocation, and result publication;
- stable content-free failure codes where applicable.

Do not record origins when the report is public, app client IDs/secrets, user
tokens, callbacks, post content, candidate identities, organizer block data, or
raw API responses.

Exercise:

1. confirm metadata advertises same-origin endpoints, S256, and required
   scopes;
2. publish a supported remote mention and complete authorization/confirmation;
3. add deterministic test favorites and a blocked test account;
4. advance/await deadline and verify candidate exclusion, freeze, result, Bot
   publications, and public verification material;
5. run one controlled invalid-authorization renewal;
6. complete one event and verify remote token invalidation plus local cleanup;
7. repeat one same-instance smoke flow to catch regression.

If either instance uses a different actor/API origin arrangement, unsupported
redirect, missing actor URI, missing metadata, or missing PKCE, record it as a
bounded compatibility result rather than weakening the production policy.

## Completion Gate

After implementation and all applicable checks pass, update
`doc/init/prd.md`, `doc/init/spec.md`, `doc/init/tech.md`, `doc/testing.md`,
`doc/operations/compose.md`, relevant component guides, environment examples,
localization catalogs, and the dependency notice/review record in the same
change. Update the README roadmap only after the complete remote flow and
required verification are finished.
