# Testing Strategy and Workflow

## Document Purpose

This document defines the project-wide testing architecture, suite boundaries,
isolation rules, tooling choices, and verification workflow for Lucky Mastodon.
It is authoritative for test design and for future testing-infrastructure
changes. Component guides continue to define application and package ownership,
while product behavior remains authoritative in `doc/init/`.

The repository implements Vitest unit/component coverage, PostgreSQL
integration, protocol fakes, Playwright, accessibility, and isolated Compose
workflows. The public, favorite-only giveaway path has a production-container
E2E test; deferred product behavior remains covered only when its implementation
exists.

## Testing Principles

- Local development, CI, and test tooling use Node.js 24 as pinned by the
  repository runtime version file.
- Test behavior at the lowest layer that can prove it. Do not repeat complete
  business-rule matrices at every layer.
- Keep tests deterministic, order-independent, and reproducible from explicitly
  created state.
- Use production infrastructure where its semantics matter. PostgreSQL must not
  be replaced by SQLite.
- Keep project-owned business logic independent of frameworks, database records,
  and external SDK types so it remains directly testable.
- Prefer observable behavior over implementation details. Browser tests use
  accessible roles, names, labels, navigation, and user-visible outcomes.
- Treat privacy, authorization, idempotency, deterministic drawing, recovery,
  and no-redraw guarantees as critical verification boundaries.
- Automated CI must not contact real Mastodon, drand, or LLM services.
- Test caches may improve performance but must never affect correctness.

## Verification Model

Static verification sits outside the three automated test levels. Real-service
compatibility remains a manual pre-launch and release activity.

| Level | Internal stages | Primary responsibility |
| --- | --- | --- |
| Unit | Node unit and React component unit, run in parallel | Isolated project-owned behavior with in-memory dependencies |
| Integration | PostgreSQL currently; project-owned transports when their adapters exist | Real infrastructure semantics and project-owned network adapter behavior |
| Compose system | Operational gate, Playwright E2E, then destructive lifecycle checks | Production images, deployment contracts, and selected complete user flows |

Static verification covers formatting, linting, TypeScript, builds, migration
history consistency, and Compose configuration. It must fail before expensive
system testing when a basic repository contract is invalid.

## Unit Tests

Vitest is the unit-test runner. Root orchestration owns shared reporting and
coverage, while workspace configurations own their environment, aliases, and
local setup.

Every test imports the Vitest APIs it uses. All Vitest projects explicitly keep
global APIs disabled, and TypeScript configurations must not include
`vitest/globals`. Colocated tests are typechecked by their workspace's standard
`tsconfig.json`; the root standard config owns repository tooling and
environment-specific integration files that cannot safely share a production
package's ambient types.

### Node Unit Tests

Node unit tests cover framework-neutral and server-side behavior such as domain
policies, state transitions, validation, deterministic selection, rate limits,
retry decisions, recovery decisions, normalization, and application services.

All infrastructure dependencies are in-memory at this level. Unit tests do not
start Docker, PostgreSQL, HTTP servers, WebSocket servers, Next.js, or the Worker
process. Time and randomness use injected deterministic implementations.

Project-owned repositories, clocks, randomness sources, adapters, task
publishers, and token services use explicit interfaces and fake
implementations. Small callable dependencies may use Vitest mock functions.

### React Component Unit Tests

React component tests are specialized unit tests and run in a jsdom Vitest
project with Testing Library. They cover synchronous components, local
interaction, pending and error presentation, input preservation, accessible
names, status semantics, focus behavior, and keyboard interaction.

Async Server Components, Next.js routing, Server Actions, and complete pages
belong to system testing. Component tests do not start a Next.js server or use
real persistence.

Component translation mocks render fully qualified localization keys.
Component tests therefore express expected copy through stable English keys
rather than localized Simplified Chinese values.

### Property-Based Tests

Targeted property-based testing uses `fast-check` inside Node unit-test files.
It is introduced when the first suitable deterministic domain algorithm exists,
not as empty framework scaffolding.

Good targets include winner uniqueness and membership, deterministic selection,
canonical ordering, snapshot digests, lifecycle invariants, idempotency, and
rate-limit arithmetic. Named example tests remain required for confirmed
business cases. Failure output must preserve the generated seed and shrink path
needed for reproduction.

Property-based testing is not a separate suite, command, or CI stage.

## Integration Tests

Integration tests exercise one real infrastructure or transport boundary
without starting the complete production deployment.

### PostgreSQL Integration

Database integration uses Vitest with a disposable real PostgreSQL instance
managed through Testcontainers. One container is created per integration run,
not per unit test. Migrations are applied from an empty database before
repository behavior is verified.

Ordinary repository tests may use transaction rollback where every operation
shares one connection. Migrations, advisory locks, task leases, concurrent
claims, and connection-loss behavior require isolated database state and
multiple real connections. Integration setup must not depend on a developer
database or the normal Compose volume.

Drizzle ORM with node-postgres is the selected persistence stack. Integration
tests verify generated and custom migrations, constraints, mappings,
transactions, idempotency, PostgreSQL-specific queries, locks, and leases.
Drizzle record types remain within `packages/db`; repository contracts expose
domain or application data.

The migration history creates the core giveaway, authorization, snapshot,
result, publication, and durable-task records. Integration tests apply it from
an empty database and verify the repository invariants used by the core path.

### Mastodon Transport Integration

Project-owned Mastodon adapters are tested against an independent local fake
HTTP and WebSocket service, keeping request construction, authentication,
serialization, response normalization, streaming handshake, closure, and the
implemented recovery behavior real.

The fake service replaces the remote Mastodon process, not the project adapter.
It uses isolated host ports and deterministic scenarios. The external-fake host
is a private repository test workspace; protocol implementations live in
independently owned modules imported by its Express/Node composition entry
point.

The code-pinned Quicknet boundary is covered by Worker unit tests for its full
endpoint, chain identity, signature verification, and one-shot deployment
check. The core system flow starts the same production Worker image with the
explicit `--use-system-test-randomness` argument so it can exercise the
drand-compatible local fake deterministically. LLM transport remains deferred
and no fake-only test project is added for behavior without a production
consumer.

## Compose System Tests

Playwright runs on the host against production web and Worker images in one
isolated Compose stack. A TypeScript parent harness executed through `tsx`
invokes the Docker Compose CLI and owns environment creation, image building,
startup, dynamic port discovery, runner coordination, diagnostics, signal
handling, and final teardown.

The system workflow is ordered:

1. Build the production application images and isolated external-fake image.
2. Start PostgreSQL and wait for health.
3. Run the declarative one-shot migration service and verify its history.
4. Start the application and external-fake processes.
5. Run non-destructive operational deployment assertions.
6. Run selected Playwright product E2E flows only when the operational gate
   succeeds.
7. Run destructive lifecycle and recovery assertions after Playwright.
8. Capture diagnostics and remove containers, networks, volumes, and unique
   image tags.

Non-destructive assertions include image identity, release metadata, expected
services, health, process count, migration completion, network isolation,
runtime hardening, and port exposure.
Destructive assertions include signal handling, graceful shutdown, restart, and
other lifecycle behavior that would alter the environment used by product
flows.

The system stack uses real PostgreSQL and production application code. The
test-only external-service process provides deterministic Mastodon HTTP and
WebSocket scenarios plus drand-compatible randomness. Canonical Mastodon links
use the host-reachable `MASTODON_ORIGIN`; application containers use the optional
`MASTODON_API_ORIGIN` transport override. Only the Compose test overlay supplies
the Worker's explicit fake-randomness command argument; production Compose has
no randomness origin or verification setting. Playwright never mocks
application modules.

Automated system tests must never use the normal developer Compose project,
developer `.env`, or persistent PostgreSQL volume. Every run receives a unique
project name, generated credentials, random host ports, and disposable storage.
Teardown runs from a finally-style path and handles interruption signals.

### Product E2E Scope

Product E2E covers explicitly selected core user flows rather than every
validation or business-rule scenario. Detailed combinations remain at unit and
integration levels. The selected path starts with a supported public mention,
completes OAuth and manual confirmation, verifies active candidate privacy,
advances only the persisted deadline and close-task schedule, and lets the real
Worker freeze, draw, publish, and expose the completed public timeline.

Browser assertions use semantic locators and verify visible outcomes,
navigation, authorization, persistence after reload, and asynchronous state
changes. Tests do not assert CSS classes, complete DOM trees, database layouts,
or internal service calls. `data-testid` is a fallback only when no meaningful
semantic locator exists.

Playwright uses only the Chromium revision pinned by the project dependency.
Cross-browser matrices and automated visual-regression testing are outside the
project testing contract.

### Local Screenshots

Screenshots are optional inspection artifacts, not assertions. They are captured
at explicit E2E checkpoints by default and can be disabled for lean local or CI
runs. They remain in a Git-ignored local artifact directory for human or agent
review.

GitHub Actions must set `TEST_SCREENSHOTS=0` when screenshot artifacts are not
needed. The same setting disables explicit checkpoint screenshots and
Playwright's automatic failure screenshots. The test suite does not maintain
image baselines, compare pixels, or snapshot DOM trees.

Set `TEST_SCREENSHOTS=0` to disable screenshots. Explicit checkpoint
screenshots are retained as Playwright attachments, and all Playwright output
remains under the Git-ignored artifact directory.

## Mock and Fake Boundaries

- Prefer injected fake implementations for project-owned interfaces.
- Use Vitest mock functions for small callable dependencies.
- Use spies only when the real implementation normally runs and the test needs
  to observe or temporarily override one method.
- Use `__mocks__` with an explicit `vi.mock` call for stable framework or
  third-party replacements such as component-level localization integration.
- Use local typed module factories for one-off third-party behavior.
- Do not enable implicit or repository-wide automocking.
- Do not use module mocking as the primary architecture for project-owned
  boundaries.
- Use process-level external fakes when the transport itself is under test or
  when production containers require an external endpoint.

## Localization Testing

Playwright resolves expected copy from English localization keys through the
real locale catalog. Tests do not embed Simplified Chinese assertions directly,
add test-only localization attributes to production markup, or introduce a fake
locale that renders keys.

Dedicated i18n tests verify locale registration, catalog shape, required
namespaces, key parity, and ICU formatting. Localization quality remains a
content-review responsibility rather than an automated string snapshot.

## Accessibility Testing

Component unit tests verify semantic roles, accessible names, alerts, live
status, focus behavior, and keyboard interaction.

System tests use `@axe-core/playwright` in real Chromium at selected stable UI
states. Automatically detectable WCAG A and AA violations fail the test.
Accessibility violation snapshots and broad suppression baselines are not
allowed; any unavoidable suppression must be narrow and documented.

Automated accessibility checks do not replace manual keyboard, focus,
screen-reader, comprehension, and inclusive-user review before release. jsdom
accessibility scans are not relied upon for layout-dependent behavior.

## Coverage Policy

Vitest uses V8 coverage and enforces one globally aggregated threshold of 80%
for lines, statements, functions, and branches. Node unit, React component, and
PostgreSQL integration projects currently contribute to the result. Future
transport integration projects contribute when their production adapters exist.

There are no per-file or per-workspace coverage gates. File-level reports remain
visible for review. Compose operational assertions and Playwright E2E do not
contribute to the numeric threshold.

Coverage includes project-owned executable behavior. Generated files,
migrations, declarative database schema, tests, fakes, configuration, and thin
framework or process composition roots are excluded. Substantial logic must not
be hidden in excluded entrypoints; it must be extracted into covered services.

## Test Ownership and Placement

Test location follows code ownership:

- Node unit tests are colocated with their source and use `*.unit.test.ts`.
- React component unit tests are colocated with components and use
  `*.component.test.tsx`.
- PostgreSQL integration tests use `*.integration.test.ts` under the database
  workspace's test directory. Future transport-test ownership is decided with
  the corresponding adapter and its consumers.
- Compose operational tests live under the repository-level Compose test area.
- Playwright tests live under the repository-level E2E area and use `*.spec.ts`.
- Test-only external services live under repository-level test fakes. A fake
  with runtime dependencies owns them in its private workspace and participates
  in the standard workspace typecheck and Vitest project discovery.

Workspace-specific fixtures and helpers remain with their owning workspace.
Repository-level support is limited to cross-application and deployment
behavior. Do not create a generic shared test package or export test helpers
from runtime packages.

## Local and CI Workflow

The default local loop runs unit tests without Docker. Integration and Compose
system tests remain explicit because they require infrastructure. Watch mode is
separate from one-shot test execution so CI and automation cannot hang.

Future CI must run check-only formatting and linting, typechecking, builds, all
coverage-producing Vitest projects, and the Compose system workflow. Node and
React unit projects run concurrently within one Vitest invocation so coverage
is aggregated before threshold enforcement. Future transport integrations may
run alongside PostgreSQL when their resources remain isolated.

On failure, infrastructure diagnostics are captured before teardown. Local
artifacts remain Git-ignored. CI artifacts must not expose secrets,
authorization material, private-event content, or reusable tokens.

The implemented local commands are:

```powershell
npm test                    # Unit and component projects; no Docker
npm run test:watch          # Unit and component watch mode
npm run test:integration    # PostgreSQL integration project
npm run test:coverage       # All Vitest projects with the global threshold
npm run test:browser:install
npm run test:system         # Isolated Compose, Playwright, and lifecycle gate
npm run test:static         # Check-only repository verification
npm run test:all            # Static, coverage, then system verification
```

GitHub Actions configuration remains deferred. The future workflow must invoke
the same check-only commands rather than introducing a separate test contract.

## Live Compatibility Validation

Real Mastodon compatibility remains outside deterministic CI. The implemented
same-instance core path has completed a manual staging exercise covering the
organizer creation link, OAuth and confirmation, candidate freeze, result
publication, public details, and verified randomness from the pinned Quicknet
chain.

The broader live compatibility matrix remains open. It includes unlisted
visibility, unsupported remote-organizer feedback, streaming origin and
authentication variants, ping and pong behavior, disconnect recovery,
pagination, rate limits, and relevant instance differences.

Live validation uses dedicated test accounts and protected credentials. It does
not replace deterministic unit, integration, or Compose system coverage.

## Core-Path Verification Status

The modular TypeScript system harness owns Compose environment isolation,
migrations, operational assertions, Playwright, destructive lifecycle checks,
diagnostics, and teardown. Its E2E flow verifies the complete public,
favorite-only happy path through production web and Worker containers. The
scaffold-only homepage expectation has been retired. Manual staging validation
has additionally exercised that same core path against live Mastodon and the
pinned, verified Quicknet chain.
