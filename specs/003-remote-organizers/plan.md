# Implementation Plan: Remote Organizer Support

**Branch**: `003-remote-organizers` | **Date**: 2026-07-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/003-remote-organizers/spec.md`

## Summary

Extend the implemented public/unlisted, favorite-only giveaway path so a Bot
mention can bind a remote author's canonical ActivityPub actor and status URIs,
register and cache one encrypted OAuth application per compatible remote
Mastodon origin, authorize the organizer on that origin with state and PKCE,
and resolve the home-local status/account IDs before confirmation. Retain
Masto.js for the operator-configured Bot origin. Add a narrow shared remote
Mastodon adapter protected by `@atproto-labs/fetch-node` for discovery, OAuth,
identity resolution, event reads, and revocation. PostgreSQL owns canonical
identity/target uniqueness, encrypted application and event credentials,
renewal links, and durable lifecycle tasks; web owns browser OAuth attempts and
callbacks; Worker owns remote mention preparation, authorization health checks,
candidate collection, cleanup, and Bot publications. Deterministic two-instance
fakes prove the complete path without contacting live services.

## Technical Context

**Language/Version**: TypeScript on Node.js 24; Next.js 16 App Router and React
19 for web; latest TypeScript 7 `tsc` executable with TypeScript 6 retained for
Next.js compiler compatibility.

**Primary Dependencies**: Existing Next.js, React, next-intl, Drizzle ORM,
node-postgres, Masto.js 7.12, Vitest, Testing Library, Playwright,
Testcontainers, and Docker Compose. Add the reviewed exact
`@atproto-labs/fetch-node` 0.3.5 dependency to `packages/mastodon`; retain
Masto.js in Worker for the trusted Bot origin and do not add Megalodon, Fedify,
or a generic OAuth SDK.

**Storage**: PostgreSQL through `packages/db` for canonical actor/status URI
identity, remote application registrations with encrypted client secrets,
home-local identity resolution, registration-bound event authorization,
one-time renewal links, credential cleanup outcomes, and durable tasks. OAuth
state, PKCE verifiers, authorization codes, browser-attempt nonces, and
pre-confirmation user tokens remain expiring web-process memory only.

**Testing**: Vitest unit/component projects; real PostgreSQL integration tests
with Testcontainers; existing static, coverage, accessibility, and build gates;
isolated Playwright/Compose system verification with distinct controlled Bot
and organizer Mastodon fake origins. Live cross-instance compatibility remains
a bounded manual release exercise.

**Target Platform**: Single-host Docker Compose deployment with one web
container, exactly one Worker container, and PostgreSQL, built from one source
revision and application version. Remote Mastodon services are external and
are never healthcheck dependencies.

**Project Type**: npm-workspaces web application plus long-running Worker and
shared TypeScript packages. The feature changes web, Worker, database,
localization, shared Mastodon contracts/transport, external fakes, system tests,
and deployment documentation without adding an app or package.

**Performance Goals**: Bound every remote call to 10 seconds and an
endpoint-specific response size. A setup or renewal callback performs no more
than the required token, account, and status-resolution requests and does not
retry non-idempotent operations automatically. Existing candidate collection
remains paginated at up to 80 accounts per page and stops at the 5,000-candidate
product limit.

**Constraints**: Open-by-default admission with an operator origin block set;
Mastodon 4.3-compatible OAuth metadata and PKCE S256; HTTPS DNS origins on the
default port only; no IP literal, private/special address, or cross-origin
redirect; actor/status URI exact matching; event-scoped application use of a
Mastodon user token; one Worker; one event per canonical target; existing
public/unlisted and favorite-only rules; predefined `zh-CN` localization only;
no secrets or privileged remote response bodies in logs or client-visible
state.

**Scale/Scope**: One Bot and Worker per deployment; one cached remote OAuth
registration per normalized origin, callback URI, scope set, and registration
version; one ephemeral setup/renewal attempt at a time per browser flow; one
encrypted authorization and at most one renewal link per event; up to 5,000
frozen candidates; a bounded live compatibility matrix rather than universal
Mastodon or Fediverse support.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

- **Community self-hosting**: PASS. Dynamic registration uses each organizer's
  Mastodon instance directly, operator blocking is local configuration, the
  guarded transport is open source, and no hosted control plane or cross-
  deployment coordination is introduced.
- **Fediverse transparency and privacy**: PASS. Canonical actor/status URIs and
  frozen candidate actor URIs make identity and result inputs explainable.
  User and application credentials are encrypted and origin-bound, transient
  OAuth material stays in memory, public surfaces remain unchanged, and all new
  organizer/Bot copy is localized.
- **Automated verification**: PASS. The plan assigns focused unit tests,
  PostgreSQL integration tests, accessibility checks, and a distinct-origin
  Compose E2E flow using deterministic fakes. Automation contacts no live
  Mastodon, drand, model service, developer database, `.env`, or persistent
  volume.
- **Architecture boundaries**: PASS. Web retains browser OAuth/session
  orchestration; Worker retains streaming, preparation, scheduling, collection,
  and cleanup; shared Mastodon code owns only common DTOs and guarded REST
  behavior; PostgreSQL owns transactional persistence; no package imports an
  app; the one-Worker and matched-image contracts remain intact.
- **Contributor and agent maintainability**: PASS. The plan names concrete
  paths, stable error/task contracts, migration and cleanup states, security
  dependency review, deterministic fake behavior, configuration validation,
  diagnostics, operations guidance, and required source-of-truth updates.

## Project Structure

### Documentation (this feature)

```text
specs/003-remote-organizers/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── configuration.md
│   ├── remote-mastodon.md
│   ├── web.md
│   └── worker-tasks.md
└── tasks.md                       # Created later by /speckit-tasks
```

### Source Code (repository root)

```text
apps/web/
├── app/[locale]/
│   ├── create/[token]/
│   │   ├── actions.ts                         # Remote confirmation revalidation
│   │   ├── create-flow.ts                     # Purpose/origin-bound OAuth attempts
│   │   ├── create-flow.unit.test.ts
│   │   └── page.tsx                           # Localized remote failure states
│   └── renew/[token]/
│       ├── page.tsx                           # Event-bound renewal entry
│       └── renewal-flow.unit.test.ts
├── app/api/auth/mastodon/
│   ├── start/route.ts                         # Setup attempt cookie + redirect
│   ├── callback/route.ts                      # Setup/renewal callback dispatch
│   └── renew/route.ts                         # Renewal attempt start
├── lib/
│   ├── mastodon-oauth-client.ts               # Bound registration/token client
│   ├── mastodon-oauth-client.unit.test.ts
│   ├── public-giveaway-runtime.ts             # Registration/remote adapter composition
│   └── public-giveaway-runtime.unit.test.ts
└── AGENTS.md                                  # Remote OAuth and secret-boundary rules

apps/worker/
├── src/
│   ├── index.ts                               # Remote adapter and task wiring
│   ├── mastodon/
│   │   └── masto-worker-adapter.ts            # Trusted Bot-origin adapter remains
│   └── tasks/
│       ├── durable-task-executor.ts           # New typed lifecycle tasks
│       ├── public-giveaway-creation.ts         # Remote URI binding/registration
│       ├── public-giveaway-authorization.ts    # Health, renewal, cleanup handlers
│       └── public-giveaway-result.ts           # Origin-bound remote collection
└── AGENTS.md                                  # Remote-read and task ownership guidance

packages/
├── AGENTS.md                                  # Shared guarded-adapter ownership
├── db/
│   ├── drizzle/
│   │   ├── 0003_remote_organizers.sql         # Identity, registration, renewal migration
│   │   └── meta/                              # Generated snapshots and journal
│   ├── src/
│   │   ├── schema.ts                          # Canonical URIs and auth lifecycle
│   │   ├── public-giveaway-repositories.ts    # Transactional bindings/replacement/cleanup
│   │   └── public-giveaway-security.ts        # Existing encrypted envelopes/digests
│   └── test/
│       └── public-giveaway-core.integration.test.ts
├── domain/
│   └── src/
│       ├── public-giveaway-core.ts             # Stable remote compatibility/state codes
│       └── public-giveaway-feedback.ts         # Remote failure classifications
├── i18n/
│   ├── messages/zh-CN/web.json                 # Setup/renewal/recovery copy
│   ├── messages/zh-CN/worker.json              # Bot warning/failure copy
│   └── src/                                    # Catalog types and validation
└── mastodon/
    ├── package.json                            # Guarded Fetch dependency
    └── src/
        ├── index.ts                            # Shared exports
        ├── public-giveaway-core.ts             # Actor/status URI DTOs and identity
        ├── remote-instance-client.ts            # Narrow guarded Mastodon REST/OAuth adapter
        ├── remote-instance-client.unit.test.ts
        ├── remote-origin-policy.ts              # Normalization, DNS/redirect policy
        └── remote-origin-policy.unit.test.ts

tests/
├── compose/
│   ├── context.ts                              # Distinct Bot/organizer fake origins
│   ├── local-test-client.ts                    # Typed remote scenarios
│   ├── run.ts                                  # Cross-instance system flow
│   └── validation.env                          # Non-secret blocked-origin baseline
├── e2e/public-giveaway-core.spec.ts            # Remote setup through publication
└── fakes/external/src/
    ├── contracts.ts                            # Remote scenarios and state snapshots
    └── mastodon/                               # Two-origin metadata/OAuth/REST behavior

compose.yaml                                    # Shared operator block configuration
compose.test.yaml                               # Test-only remote transport routing
.env.example                                    # Operator block contract
.env.staging.example                            # Staging-safe example
package-lock.json                               # Single workspace dependency lock
doc/init/{prd,spec,tech}.md                     # Authoritative behavior and architecture
doc/testing.md                                  # Two-instance fake and suite boundaries
doc/operations/compose.md                       # Configuration, migration, diagnostics, recovery
README.md                                       # Roadmap only after implementation verification
AGENTS.md                                       # Repository current state after completion
```

**Structure Decision**: Extend the current workspaces in place. Web owns
browser authorization attempts, callback cookies, pending grants, confirmation,
and renewal pages. Worker owns remote mention preparation, scheduled health,
candidate collection, and credential cleanup. `packages/mastodon` owns the
shared normalized URI contracts and guarded remote endpoint adapter because
both apps use them; it does not own either app's workflow. PostgreSQL owns
uniqueness, encrypted registration/event credentials, renewal links, and task
idempotency. The existing external-fake workspace gains a second logical
Mastodon origin rather than adding another deployable application.

## Phase 0 Research

Research decisions are recorded in [research.md](research.md). Phase 0 resolves:

- open-source Mastodon/OAuth client fit and maintenance evidence;
- an SSRF- and DNS-rebinding-safe Fetch implementation for arbitrary origins;
- authoritative actor/status identity and home-local REST ID resolution;
- the Mastodon 4.3 metadata, PKCE, scope, and dynamic registration baseline;
- encrypted per-origin application registration reuse;
- ephemeral setup/renewal attempt binding and callback security;
- prospective operator block semantics and configuration;
- remote authorization health, replacement, revocation, and local deletion;
- deterministic two-origin verification and bounded live staging.

## Phase 1 Design

Phase 1 produces:

- [data-model.md](data-model.md) for canonical identity/target fields,
  remote registrations, creation bindings, event authorization lifecycle,
  renewal links, candidate identity, and state transitions;
- [contracts/remote-mastodon.md](contracts/remote-mastodon.md) for origin
  policy, compatibility metadata, endpoints, DTOs, scopes, redirects, response
  bounds, and stable failures;
- [contracts/web.md](contracts/web.md) for setup/renewal start, browser binding,
  callback, confirmation revalidation, cookies, and localized results;
- [contracts/configuration.md](contracts/configuration.md) for operator blocks,
  secret wiring, validation, and test-only transport isolation;
- [contracts/worker-tasks.md](contracts/worker-tasks.md) for ID-only task
  payloads, timing, idempotency, failure, and cleanup;
- [quickstart.md](quickstart.md) for focused, PostgreSQL, accessibility,
  isolated Compose, and bounded live compatibility verification.

## Post-Design Constitution Check

- **Community self-hosting**: PASS. The design uses open-source dependencies,
  local PostgreSQL, per-origin Mastodon registration, and environment-based
  operator controls. It adds no required cloud service or private deployment
  knowledge.
- **Fediverse transparency and privacy**: PASS. Contracts distinguish global
  actor/status URIs from local representations, bind every credential to an
  origin and event, exclude secrets from tasks/logs/client state, delete user
  tokens after bounded revocation, and localize every new visible outcome.
- **Automated verification**: PASS. The data model and contracts identify the
  lowest sufficient tests for normalization, DNS/redirect security, OAuth
  binding, concurrent uniqueness, renewal, cleanup, candidate equivalence, and
  full two-origin E2E behavior. All automated dependencies remain local and
  deterministic.
- **Architecture boundaries**: PASS. The shared package exposes protocol
  contracts and transport only; web and Worker retain their workflows;
  PostgreSQL remains the tested persistence semantics; dependencies are owned
  by importers; no application imports another; exactly one Worker remains.
- **Contributor and agent maintainability**: PASS. Exact files, external
  contracts, migration rules, task states, stable diagnostics, dependency
  review notes, configuration, fake behavior, validation commands, and required
  documentation updates are all recorded.

All Phase 0 unknowns are resolved. No post-design gate violation remains.

## Complexity Tracking

No constitution violations require justification at either gate.
