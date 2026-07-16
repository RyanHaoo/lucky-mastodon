# Testing Strategy and Workflow

## Document Purpose

This document defines the project-wide testing architecture, suite boundaries,
isolation rules, tooling choices, and verification workflow for Lucky Mastodon.
It is authoritative for test design and for future testing-infrastructure
changes. Component guides continue to define application and package ownership,
while product behavior remains authoritative in `doc/init/`.

The repository currently has only scaffold-level Compose verification. The
Vitest, PostgreSQL integration, Mastodon transport, Playwright, coverage, and
accessibility workflows described here are confirmed target architecture until
their implementation is complete. Do not infer that a planned command or suite
already exists from this document.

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
| Integration | PostgreSQL and Mastodon transport, run in parallel | Real database semantics and project-owned network adapter behavior |
| Compose system | Operational gate, Playwright E2E, then destructive lifecycle checks | Production images, deployment contracts, and selected complete user flows |

Static verification covers formatting, linting, TypeScript, builds, migration
history consistency, and Compose configuration. It must fail before expensive
system testing when a basic repository contract is invalid.

## Unit Tests

Vitest is the unit-test runner. Root orchestration owns shared reporting and
coverage, while workspace configurations own their environment, aliases, and
local setup.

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

### Mastodon Transport Integration

Mastodon transport integration runs project-owned adapters against a local fake
HTTP and WebSocket service. The adapter implementation, request construction,
authentication, serialization, pagination, response normalization, error
classification, streaming handshake, closure, and relevant recovery behavior
remain real.

The fake service replaces the remote Mastodon process, not the project adapter.
It uses random local ports and deterministic scenarios. Its implementation may
also back the test-only Compose service when practical.

drand and LLM integrations remain covered through unit-level adapter fakes and
deterministic Compose endpoints until their project-owned transport behavior
becomes complex enough to justify dedicated integration suites.

## Compose System Tests

Playwright runs on the host against production web and Worker images in one
isolated Compose stack. A plain Node.js parent harness invokes the Docker
Compose CLI and owns environment creation, image building, startup, dynamic port
discovery, runner coordination, diagnostics, signal handling, and final
teardown.

The system workflow is ordered:

1. Start the isolated stack and complete migrations.
2. Run non-destructive operational deployment assertions.
3. Run selected Playwright product E2E flows only when the operational gate
   succeeds.
4. Run destructive lifecycle and recovery assertions after Playwright.
5. Capture diagnostics and remove containers, networks, volumes, and unique
   image tags.

Non-destructive assertions include image identity, release metadata, expected
services, health, process count, migration completion, and port exposure.
Destructive assertions include signal handling, graceful shutdown, restart, and
other lifecycle behavior that would alter the environment used by product
flows.

The system stack uses real PostgreSQL and production application code.
Mastodon, drand, and LLM services are deterministic external fakes configured
through the test-only Compose environment. Playwright never mocks application
modules.

Automated system tests must never use the normal developer Compose project,
developer `.env`, or persistent PostgreSQL volume. Every run receives a unique
project name, generated credentials, random host ports, and disposable storage.
Teardown runs from a finally-style path and handles interruption signals.

### Product E2E Scope

Product E2E covers explicitly selected core user flows rather than every
validation or business-rule scenario. Detailed combinations remain at unit and
integration levels. Core flows are not yet selected because the product
behavior is not implemented; the initial framework keeps one dummy flow until
real acceptance paths are available.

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
only at explicitly selected visual-change checkpoints when a local flag enables
them. They remain in a Git-ignored local artifact directory for human or agent
review.

GitHub Actions does not enable, retain, or upload screenshot generation. The
test suite does not maintain image baselines, compare pixels, or snapshot DOM
trees.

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
for lines, statements, functions, and branches. Node unit, React component,
PostgreSQL integration, and Mastodon transport integration projects all
contribute to the result.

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
- PostgreSQL and Mastodon integration tests use `*.integration.test.ts` under
  the owning workspace's test directory.
- Compose operational tests live under the repository-level Compose test area.
- Playwright tests live under the repository-level E2E area and use `*.spec.ts`.
- Test-only external services live under repository-level test fakes.

Workspace-specific fixtures and helpers remain with their owning workspace.
Repository-level support is limited to cross-application and deployment
behavior. Do not create a generic shared test package or export test helpers
from runtime packages.

## Local and CI Workflow

The default local loop runs unit tests without Docker. Integration and Compose
system tests remain explicit because they require infrastructure. Watch mode is
separate from one-shot test execution so CI and automation cannot hang.

CI runs check-only formatting and linting, typechecking, builds, all
coverage-producing Vitest projects, and the Compose system workflow. Node and
React unit projects run concurrently within one Vitest invocation so coverage
is aggregated before threshold enforcement. PostgreSQL and Mastodon integration
stages may also run concurrently when their resources remain isolated.

On failure, infrastructure diagnostics are captured before teardown. Local
artifacts remain Git-ignored. CI artifacts must not expose secrets,
authorization material, private-event content, or reusable tokens.

## Live Compatibility Validation

Real Mastodon compatibility remains outside deterministic CI. Manual validation
must cover OAuth scopes, remote organizers, visibility, streaming origin,
WebSocket authentication, ping and pong, recovery pagination, reply behavior,
and relevant instance compatibility.

Live validation uses dedicated test accounts and protected credentials. It does
not replace deterministic unit, integration, or Compose system coverage.

## Transitional Scaffold Verification

The existing monolithic Compose verification script is transitional. The test
framework implementation must replace it atomically with the Node harness,
operational assertions, and Playwright workflow described here. Do not extend
the current script as the long-term test architecture, and do not remove it
before its required scaffold assertions have equivalent coverage.
