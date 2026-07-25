# Lucky Mastodon Agent Guide

## Documentation Map and Maintenance Rules

This file is the repository-wide entry point for coding agents. Read it before
changing the project, then read the nearest component `AGENTS.md` and the
relevant source-of-truth document.

| Document | Audience and authority |
| --- | --- |
| [README.md](README.md) | Human-facing product introduction, project status, roadmap, and contribution entry point. Do not place development SOP here. |
| `AGENTS.md` | Repository structure, global workflow, and project-wide engineering rules. |
| [Web guide](apps/web/AGENTS.md) | Rules local to the Next.js application. |
| [Worker guide](apps/worker/AGENTS.md) | Rules local to the long-running Worker. |
| [Shared-package guide](packages/AGENTS.md) | Dependency and ownership rules for shared packages. |
| [Localization guide](packages/i18n/AGENTS.md) | Catalog layout and framework boundary rules. |
| [Product requirements](doc/init/prd.md) | Product intent, audience, goals, non-goals, and confirmed trade-offs. |
| [Feature specification](doc/init/spec.md) | Authoritative user-visible behavior and business rules. |
| [Technical design](doc/init/tech.md) | Architecture, runtime contracts, component boundaries, and deferred technical decisions. |
| [Testing guide](doc/testing.md) | Test levels, tooling boundaries, isolation, coverage, system verification, and CI workflow. |
| [Compose operations](doc/operations/compose.md) | Environment setup, container operations, health inspection, and data-safety procedures. |

Keep these documents focused and non-duplicative. Update the relevant guide in
the same change whenever behavior, repository structure, commands, boundaries,
or operational procedures change. Update the README roadmap only after the full
user-visible behavior and its required verification are implemented. Files in
`doc/archive/` are historical context, not current authority.

## Current State

The repository implements one public/unlisted organizer lifecycle with
favorite, boost, reply, and arbitrary inclusive-OR eligibility for any
supported Mastodon instance. Canonical actor/status URIs and
connection-scoped representations bind identity; every event uses one opaque
instance connection for creation, renewal, freeze, revocation, and cleanup.
Production-container E2E flows exercise the same product assertions with the
organizer origin equal to and different from the Bot origin, including guarded
failure paths. The unified lifecycle has completed controlled two-origin live
staging validation, including configured-origin least-privilege OAuth,
invalid-token renewal through freeze, favorite/boost/reply inclusive-OR
collection, result publication, credential cleanup, and Quicknet verification.
Private events, editing, cancellation, and additional locales are deferred.

## Repository Shape

```text
.
├── apps/
│   ├── web/              # Next.js application
│   └── worker/           # Long-running Node.js process
├── packages/
│   ├── domain/           # Product rules and contracts
│   ├── db/               # PostgreSQL persistence
│   ├── i18n/             # Shared locale catalogs and types
│   └── mastodon/         # Shared Mastodon contracts and adapters
├── tests/
│   └── fakes/external/   # Private workspace for external protocol fakes
├── doc/                  # Product, specification, architecture, testing, and operations
├── Dockerfile            # Web and Worker image targets
├── compose.yaml          # Web, Worker, and PostgreSQL stack
└── package.json          # Workspace commands and shared application version
```

This tree is an orientation aid, not an exhaustive file index. Use the ownership
table below and the nearest component guide before making changes.

## Where to Work

| Area | Location | Responsibility |
| --- | --- | --- |
| Web | `apps/web/` | Next.js pages, UI, browser-facing authorization, Route Handlers, Server Actions, and web health. |
| Worker | `apps/worker/` | Persistent notification supervision, recovery, durable tasks, scheduling, and Worker health. |
| Domain | `packages/domain/` | Framework-neutral entities, policies, contracts, and structured result codes. |
| Database | `packages/db/` | PostgreSQL schema, migrations, repositories, transactions, tasks, and locks. |
| Localization | `packages/i18n/` | Locale configuration, catalogs, catalog types, and framework-neutral accessors. |
| Mastodon | `packages/mastodon/` | Mastodon contracts and adapters genuinely shared by more than one app. |
| Repository tooling | `tests/` and root config | Workspace checks, integration and system tests, external fakes, formatting, and build orchestration. |
| Deployment | `Dockerfile`, `compose.yaml` | Coupled web/Worker images and the baseline self-hosted stack. |
| Product behavior | `doc/init/` | Product intent, user-visible rules, and technical architecture. |
| Testing strategy | `doc/testing.md` | Test levels, statelessness, mocks, coverage, system verification, and CI policy. |

## Architecture Invariants

- Treat the repository as one npm-workspaces application with one lockfile,
  version, history, and release. The root `package.json` is the sole application
  version source; private workspace manifests omit `version`, and internal
  workspace dependencies use `"*"`. Workspaces are not independently
  published, versioned, or deployed.
- Apps may import shared packages. Shared packages must not import apps, and the
  internal dependency graph must remain explicit and acyclic.
- Code used by only one app stays in that app. Do not create a generic shared
  utility package.
- Keep domain behavior independent of Next.js, Express, PostgreSQL clients,
  Masto.js types, and localization catalogs.
- Keep app-specific Mastodon workflows in their owning app. Streaming and
  recovery belong to the Worker; OAuth routes and browser sessions belong to web.
- Business code must not classify organizers as local or remote. Resolve the
  event's required `instanceConnectionId` through the infrastructure registry;
  configured credentials and dynamically registered credentials are private
  provisioning details.
- Keep synchronous organizer-requested model assistance, production prompts,
  structured-output validation, and transient form merge state in web. Worker
  ingestion may persist the source snapshots web later reads, but the Worker
  must not call the model service.
- Persist canonical non-empty eligibility rule arrays and the event-bound Bot
  identity. Candidate collection is a resumable source union; apply organizer,
  Bot, and block exclusions once, enforce the 4,095 final limit, and never
  persist reply bodies or per-source evidence that is unnecessary after union.
- Run exactly one Worker process per deployment. Web and Worker use separate
  images from the same application version and source revision.
- Durable Worker work runs through pg-boss in the existing PostgreSQL database.
  Application migrations own queue schema installation and upgrades; runtime
  must start with pg-boss schema migration disabled and must not restore a
  handwritten polling, claiming, lease, or retry loop.
- Classify Mastodon availability per connection and operation family. A failure
  on one instance or family must not pause healthy origins or unrelated work.
  Definite reads may resume from durable progress, ambiguous writes must
  reconcile before another post, and permanent request outcomes must stop
  without outage retry.
- Compose healthchecks represent process liveness. Do not add readiness or
  business dependency checks until their application behavior exists.

## Development Workflow

### Development

```sh
npm install
npm run dev
npm run dev:worker
npm run dev:system
```

`npm run dev` starts web only. Run the Worker separately when its behavior is in
scope. `npm run dev:system` builds and starts an isolated, production-image
Compose stack with local external fakes for interactive full-flow inspection.
It is intentionally long-lived and command-driven; it does not seed an
organizer, creation link, event, or notification until `prepare` is instructed.
`prepare` selects `configured` or `other` organizer origin independently from
the Mastodon behavior scenario.

The interactive commands are:

```text
prepare <organizer-origin> <mastodon-scenario> <model-scenario> [delay-ms]
model <model-scenario> [delay-ms]
state
help
stop
```

Wait for `DEV_SYSTEM_READY` and record the following `project=`, `web=`, and
`artifacts=` markers before using the stack. Each command emits
`COMMAND_STARTED`, then `COMMAND_OK` or `COMMAND_FAILED`; clean shutdown emits
`DEV_SYSTEM_STOPPED`, and terminal startup/runtime failure emits
`DEV_SYSTEM_FAILED`.

Agents must start `dev:system` only as a yielded persistent PTY session. After
the ready marker, announce the printed web URL, run bounded browser probes in a
subsequent tool call, and send interactive commands through the existing
session's stdin. Always send `stop` when finished and wait for
`DEV_SYSTEM_STOPPED`. If graceful cleanup fails, use only the exact printed
Compose project in the fallback cleanup documented in the
[Compose operations guide](doc/operations/compose.md); never target a generic or
developer-selected project name.

### Validation

```powershell
npm run typecheck
npm run build
npm run precommit
npm test
npm run test:integration
npm run test:coverage
npm run test:static
```

`precommit` runs check-only Biome verification and typechecks every workspace.
Use `format` and `lint` explicitly when applying fixes. The `tsc` executable is
latest TypeScript 7 for blazing fast check speed, while the
`typescript` package name resolves to TypeScript 6 for stable Next.js compiler
API compatibility for now. Use `tsc6` only when directly diagnosing that compatibility
layer. `npm audit` addressing is not enforced.

### Full-Stack Verification

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
npm run test:system
```

Use the isolated Compose test for changes to Docker, Compose, app startup,
healthchecks, environment wiring, or shutdown behavior. Follow the
[operations guide](doc/operations/compose.md) for manual container work.
The [testing guide](doc/testing.md) defines the implemented suite boundaries,
local commands, isolation rules, coverage policy, and deferred test categories.
Install the pinned Chromium revision once with
`npm run test:browser:install`; use `npm run test:all` for the complete local
verification workflow.

### Configured Model Compatibility

```powershell
npm run evaluate:model --workspace @lucky-mastodon/web
```

This opt-in command contacts the hoster-configured model service with exactly
ten synthetic cases through the production prompt/schema/adapter. It is not an
ordinary test or CI step. Never run it unintentionally, and never add real post
content, prompts, completions, or credentials to its fixtures or reports.

## Global Code and File Requirements

- Write source code, comments, identifiers, developer documentation, and
  configuration guidance in English.
- Resolve user-visible frontend text and Bot messages through localization
  resources. Keep localization keys and source identifiers in English.
- Use UTF-8 and LF for source, Markdown, JSON, YAML, and configuration. Preserve
  CRLF only for `.bat` and `.cmd`. `.gitattributes` is authoritative.
- Keep runtime dependencies in the workspace that imports them. Root dependencies
  are repository tooling only.
- When external documentation is required, use available local skills first,
  Context7 second, and web search only as fallback. Record reusable Context7
  library IDs in this file.
- Import Vitest APIs explicitly in every test. Ambient `vitest/globals` types
  and Vitest's global API mode are prohibited. Colocated unit tests are checked
  by their workspace `tsconfig.json`; the root `tsconfig.json` owns repository
  test tooling and environment-specific integration files that must not alter a
  production package's ambient types.
- Never commit secrets, `.env`, generated build output, dependency directories,
  or local verification artifacts.
- Treat model endpoints, credentials, prompts, completions, and provider errors
  as server-only operational data. Only content-free stable codes and aggregate
  compatibility results may enter diagnostics.
- Route local external-fake controls through the typed `createLocalTestClient`
  boundary. Its preparation, `configureMastodon`, `configureModel`, and
  `readState` operations are shared by interactive development and system E2E;
  do not add direct test-control `fetch` calls in new harness or browser code.
