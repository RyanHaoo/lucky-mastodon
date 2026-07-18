# Implementation Plan: Public Giveaway Core Path

**Branch**: `001-public-giveaway-core` | **Date**: 2026-07-18 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-public-giveaway-core/spec.md`

## Summary

Implement the core public giveaway path from Mastodon mention to public result.
The implementation follows the existing monorepo scaffold: Next.js owns
creation links, OAuth callbacks, confirmation pages, and public details pages;
the Worker owns Mastodon notification ingestion, durable task execution,
favorite freezing, randomness waiting, and Bot publication; shared packages own
domain rules, PostgreSQL persistence, localized messages, and reusable Mastodon
boundary contracts. The scope is same-instance, public/unlisted, favorite-only,
manual form configuration, with full public reproducibility material and one
automated end-to-end system flow using controlled fakes.

## Technical Context

**Language/Version**: TypeScript on Node.js 24; Next.js 16 App Router for web;
Worker emitted as a Node ESM bundle.

**Primary Dependencies**: Existing workspaces and tools: Next.js, React,
next-intl, shadcn/ui primitives, Lucide icons, Express health server, Drizzle
ORM, node-postgres, Vitest, Playwright, Testcontainers, Docker Compose.
Workspace-owned additions are intentionally narrow: add `masto` in the Worker
for Mastodon streaming; use built-in Web/Node APIs for OAuth, server-side
session cookies, token generation, token digests, and credential encryption;
defer `drand-client` to the Worker randomness task if public randomness
verification needs the client library. `packages/mastodon` remains dependency-
free unless it directly imports an external client.

**Storage**: PostgreSQL through `packages/db` Drizzle schema, migrations,
repositories, transactions, leases, and durable tasks. No SQLite or in-memory
replacement where persistence semantics matter.

**Testing**: Vitest unit/component tests, PostgreSQL integration tests with
Testcontainers, repository Playwright system E2E through the isolated Compose
harness, and static checks through existing npm scripts. Automated tests use
local fakes for Mastodon and drand-compatible public randomness; they do not
contact live external services.

**Target Platform**: Single-host Docker Compose deployment running one web
container, exactly one Worker container, and PostgreSQL, built from the same
source revision and application version.

**Project Type**: Monorepo web application plus long-running Worker and shared
TypeScript packages.

**Performance Goals**: The creation page and public details page should render
without waiting for Worker tasks. User confirmation returns after event
activation and task scheduling, not after freeze or draw. The core E2E scenario
must complete inside the existing system-test timeout budget.

**Constraints**: Preserve one Worker process, no in-process web background work,
no real Mastodon/drand/LLM access from automation, no LLM controls in this
feature, same-instance organizers only, 5,000-candidate maximum, all
user-visible web and Bot copy resolved through `zh-CN` catalogs.

**Scale/Scope**: One Bot account per deployment, one event per target post,
public/unlisted target posts only, favorite-only eligibility, winner count 1 to
20, candidate snapshot up to 5,000 accounts, core path plus explicit
unsupported feedback for deferred paths.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Community self-hosting**: PASS. The plan preserves Docker Compose,
  PostgreSQL, one web image, one Worker image, and no cloud-specific runtime
  requirement.
- **Fediverse transparency and privacy**: PASS. Public results include full
  reproducibility material, creation links are direct organizer-only replies,
  event authorization is isolated, and user-visible text resolves through
  localization catalogs.
- **Automated verification**: PASS. The plan requires unit/integration/system
  verification and uses controlled fakes instead of real Mastodon, drand, LLM,
  developer databases, or persistent Compose volumes.
- **Architecture boundaries**: PASS. Web, Worker, domain, db, i18n, mastodon,
  and tests keep their documented ownership. Exactly one Worker remains the
  deployment contract.
- **Contributor and agent maintainability**: PASS. The plan includes updates to
  component guides, testing guidance, operations/environment documentation, and
  reusable localized Bot feedback patterns.

## Project Structure

### Documentation (this feature)

```text
specs/001-public-giveaway-core/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── external-services.md
│   ├── web.md
│   └── worker-tasks.md
└── tasks.md              # Created later by /speckit-tasks
```

### Source Code (repository root)

```text
apps/
├── web/
│   ├── app/[locale]/
│   │   ├── create/[token]/        # Creation-link page and confirmation flow
│   │   └── giveaways/[publicId]/  # Public details page
│   ├── app/api/auth/mastodon/     # OAuth start/callback route handlers
│   ├── components/                # Web-only form and details components
│   └── i18n/                      # Next-specific locale integration
└── worker/
    └── src/
        ├── index.ts               # Process composition and health
        ├── mastodon/              # Worker-owned stream supervisor
        └── tasks/                 # Durable task executor and handlers

packages/
├── domain/
│   └── src/                       # Framework-neutral event rules and draw logic
├── db/
│   ├── drizzle/                   # Product migrations
│   └── src/                       # Schema, repositories, locks, tasks
├── i18n/
│   └── messages/zh-CN/            # Web and Worker message catalogs
└── mastodon/
    └── src/                       # Shared Mastodon DTOs, normalization, REST boundary

tests/
├── compose/                       # Existing isolated system harness
├── e2e/                           # Playwright core giveaway path
└── fakes/external/                # Local Mastodon and randomness fake modules
```

**Structure Decision**: Use the current single-application npm workspace
structure. Add only feature-owned modules inside existing apps/packages/tests;
do not create a new shared utility package or a separate test package.

## Phase 0 Research

Research decisions are recorded in [research.md](research.md). All technical
unknowns from this plan are resolved there.

## Phase 1 Design

Design artifacts are recorded in:

- [data-model.md](data-model.md)
- [contracts/web.md](contracts/web.md)
- [contracts/worker-tasks.md](contracts/worker-tasks.md)
- [contracts/external-services.md](contracts/external-services.md)
- [quickstart.md](quickstart.md)

### Public Details Design Direction

The public details page uses a mobile-first chronological timeline. Each
lifecycle record is an independently foldable disclosure section expanded by
default. The read model supplies entry kinds and stage-owned data; the web
component owns responsive composition and disclosure interaction without
reinterpreting event state.

For this MVP, persisted data can produce `event-start`, `ongoing`, `drawing`,
`frozen`, `result`, `published`, and `failed`. The projection and component
contract reserve `event-update` and `canceled` for later features, but the MVP
does not create those records. Candidate rows belong only to `frozen`;
randomness and winners belong only to `result`; the result-toot link and final
completion statement belong only to `published`. There is no separate
verification footer.

[public-details-mobile-timeline-reference.png](public-details-mobile-timeline-reference.png)
is a non-authoritative visual reference for hierarchy and mobile composition.
It is not a pixel-exact target and must not override behavior, content,
accessibility, responsive rules, or states in [spec.md](spec.md). The written
feature specification is the sole authority.

## Post-Design Constitution Check

- **Community self-hosting**: PASS. Contracts use the existing Compose system
  harness and local fake service; no hosted platform is introduced.
- **Fediverse transparency and privacy**: PASS. Data model includes immutable
  candidate snapshots, digests, randomness records, direct creation-link
  delivery, and hidden authorization material.
- **Automated verification**: PASS. Quickstart and contracts require
  deterministic unit, PostgreSQL integration, and Compose E2E coverage with
  local fakes only.
- **Architecture boundaries**: PASS. Data and task contracts preserve package
  ownership and one Worker execution.
- **Contributor and agent maintainability**: PASS. The artifacts identify
  documentation, catalog, diagnostics, and fake-service updates needed for
  implementation.

## Complexity Tracking

No constitution violations require justification.
