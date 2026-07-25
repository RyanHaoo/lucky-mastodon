# Testing Strategy and Workflow

## Document Purpose

This document defines the project-wide testing architecture, suite boundaries,
isolation rules, tooling choices, and verification workflow for Lucky Mastodon.
It is authoritative for test design and for future testing-infrastructure
changes. Component guides continue to define application and package ownership,
while product behavior remains authoritative in `doc/init/`.

The repository implements Vitest unit/component coverage, PostgreSQL
integration, protocol fakes, Playwright, accessibility, and isolated Compose
workflows. The deterministic two-origin public/unlisted suite applies one
organizer contract with the organizer origin equal to and different from the
Bot origin. Production-container coverage includes favorite, boost, reply, and
inclusive-OR collection; creation, renewal, freeze, cleanup, timezone behavior,
optional model assistance, and close/draw/publication. Deferred product
behavior remains covered only when its implementation exists.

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

Assisted-creation unit coverage owns model configuration classification, the
closed structured-output schema and prompt boundary, transport controls, safe
error mapping, semantic proposal filtering, timezone enumeration and strict
civil-time resolution, source-snapshot normalization, Server Action outcomes,
and late or out-of-order response rules. Tests assert stable codes and
allowlisted values rather than raw provider errors or generated text.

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

The creation-form component suite covers blank business fields, explicit
favorite selection, browser timezone detection and fallback, offset-first
search and keyboard behavior, exact deadline previews, preserved validation
input, independent pending regions, disclosure, proposal merge protection,
organizer-edit precedence, repeated and timed-out requests, and the guarantee
that assistance never confirms the form.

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
shares one connection. Migrations, advisory locks, pg-boss scheduling,
concurrent execution, and connection-loss behavior require isolated database
state and multiple real connections. Integration setup must not depend on a
developer database or the normal Compose volume.

Drizzle ORM with node-postgres is the selected persistence stack. Integration
tests verify generated and custom migrations, constraints, mappings,
transactions, idempotency, PostgreSQL-specific queries, locks, and leases.
Drizzle record types remain within `packages/db`; repository contracts expose
domain or application data.

The migration history is one generated fresh baseline for the pre-publication
MVP. Integration tests apply it from an empty database and verify instance
connection uniqueness, non-null event bindings, global account/target identity,
concurrent representation upserts, later canonical-URI attachment, collision
refusal, authorization, snapshots, results, publications, and durable tasks.
There is no conversion or backfill test because local and staging data are reset
for this baseline. Repository checks additionally verify complete
content-warning/publication snapshots, the non-negative attempt constraint,
atomic per-link attempt reservation at the configured maximum, persistence
across reloads, and rejection of missing, expired, or used links without
consuming an attempt. Multi-connection tests
submit confirmation concurrently and verify one `created` plus one
`already_created` result, including recovery after pending authorization state
has been deleted and a retry payload has changed.

### Mastodon Transport Integration

Project-owned Mastodon adapters are tested against an independent local fake
HTTP and WebSocket service, keeping request construction, authentication,
serialization, response normalization, streaming handshake, closure, and the
implemented recovery behavior real.

The fake service replaces Mastodon processes, not the project adapter.
It uses isolated host ports and deterministic scenarios. The external-fake host
is a private repository test workspace; protocol implementations live in
independently owned modules imported by its Express/Node composition entry
point.

System tests select `organizerOrigin` independently from Mastodon behavior and
run the same assertions with `configured` and `other`. Both logical origins
route to the private fake only through the Compose test overlay.
`createLocalTestClient` is the sole scenario-control boundary. Production
Compose is asserted not to expose the
test-only origin mapping; runtime guards additionally require
explicit enablement, loopback Bot/application origins, an exact mapped origin,
and manual redirects. The fake covers success plus unsafe redirect,
incompatible metadata, missing S256/scopes, denial, malformed response, rate
limit, outage, invalid authorization, renewal, and cleanup scenarios. Its
configured application intentionally omits `read:search`; authorization rejects
any scope not registered to that application, and the search endpoint rejects
tokens that were not granted `read:search`. This makes the configured-origin
system journey prove direct status lookup rather than passing through an
over-permissive fake. Dynamically registered applications retain the complete
resolution scope set.

Instance-outage tests use typed fault controls only through
`createLocalTestClient`. A fault is scoped by logical origin, protocol phase,
and derived operation family. Controls cover timeout, reset, active-stream
disconnect, maintenance, rate limit with `Retry-After`, partial pages,
accepted-then-lost writes, permanent rejection, idempotency-window expiry, and
explicit recovery. System coverage includes same-origin and different-origin
flows, stream/REST catch-up overlap, OAuth restart, exact confirmation-draft
restoration, freeze delay and resumption, permanent first-response outcome, and
existing-event publication failure visibility.

The code-pinned Quicknet boundary is covered by Worker unit tests for its full
endpoint, chain identity, signature verification, and one-shot deployment
check. The core system flow starts the same production Worker image with the
explicit `--use-system-test-randomness` argument so it can exercise the
drand-compatible local fake deterministically. The same external-fakes process
exposes a local OpenAI-compatible Chat Completions router with deterministic
complete, partial, empty, malformed, failure, and delay scenarios. It validates
the production envelope and privacy exclusions, keeps only counters and
scenario state, and never retains credentials or submitted post text.

## Interactive Local System

`npm run dev:system` is a long-lived manual development environment, not an
automated test or acceptance gate. It builds the production web and Worker
images, starts PostgreSQL and deterministic external fakes in an isolated
Compose project, publishes a loopback web URL, and waits for interactive stdin
commands. The application begins with no creation records, notification
emissions, or publications; startup alone must not create a happy path.

The harness emits a machine-readable ready block containing
`DEV_SYSTEM_READY`, `project=`, `web=`, and `artifacts=`, followed by the
`dev-system>` prompt. It accepts:

```text
prepare <organizer-origin> <mastodon-scenario> <model-scenario> [delay-ms]
model <model-scenario> [delay-ms]
state
help
stop
```

`prepare` explicitly prepares one complete creation flow and returns the entry
information needed for browser inspection. `organizer-origin` is `configured`
or `other`; the Mastodon scenario controls behavior independently. `model`
changes only the model fake
for subsequent assistance calls. `state` reads content-safe fake state without
mutating it, `help` prints the command contract, and `stop` performs graceful
stack cleanup. Every command is delimited by `COMMAND_STARTED <command>` and
either `COMMAND_OK <command>` or `COMMAND_FAILED <command> <code>`. Successful
shutdown emits `DEV_SYSTEM_STOPPED`; unrecoverable startup or runtime failure
emits `DEV_SYSTEM_FAILED <code>`.

The interactive environment and `npm run test:system` must remain isolated.
Each owns a distinct generated Compose project, temporary environment file,
random loopback ports, disposable PostgreSQL volume, image names, and artifact
directory. Starting, preparing, stopping, or fallback-cleaning `dev:system`
must never inspect, seed, reuse, or remove a concurrently running system-test
project. Conversely, `test:system` remains self-running, assertion-driven, and
always tears down; it does not enter the interactive command loop.

### Local Test-Control Client Boundary

Interactive development and system E2E share the typed
`createLocalTestClient` factory rather than issuing ad hoc requests to
test-control routes. Its public operations are `prepareCreationFlow`,
`prepareUnsupportedFlow`, `configureMastodon`, `configureModel`, and
`readState`; creation preparation and Mastodon configuration accept independent
organizer-origin and behavior fields. Their request, scenario, and state types come
from `@lucky-mastodon/external-fakes/contracts`. The client is repository test
tooling only and must not enter production application packages or browser
bundles. External-fake route changes update the shared contracts, fake router,
typed client, and both consumers together.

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
WebSocket scenarios, drand-compatible randomness, and the model-service
scenarios. Canonical Mastodon links
use the host-reachable `MASTODON_ORIGIN`; application containers use the optional
`MASTODON_API_ORIGIN` transport override. Only the web container receives the
isolated model configuration; Worker, PostgreSQL, and browser-facing capability
data receive no model credential. Only the Compose test overlay supplies
the Worker's explicit fake-randomness command argument; production Compose has
no randomness origin or verification setting. Playwright never mocks
application modules.

Automated system tests must never use the normal developer Compose project,
developer `.env`, or persistent PostgreSQL volume. Every run receives a unique
project name, generated credentials, random host ports, and disposable storage.
Teardown runs from a finally-style path and handles interruption signals.

### Product E2E Scope

Product E2E covers explicitly selected core user flows rather than multiplying
all seven rule sets by both organizer origins. Unit and integration tests own
the exhaustive canonical-rule and persistence matrices. Representative
production-container journeys prove configured-origin favorite, other-origin
boost, reply under both origin relationships, the all-source inclusive union,
Bot/organizer/block exclusion, localized OR summaries, reply-content privacy,
transient source recovery, definitive confirmation rejection, and the exact
4,095/4,096 boundaries. They retain the core connection-bound OAuth, manual and
assisted confirmation, fully qualified organizer display, retry idempotency,
active candidate privacy, invalid-token renewal, wrong-account and replay
refusal, draw, one Bot result, revocation, and ciphertext cleanup assertions.
Additional journeys cover blocked, unsafe, incompatible, and unavailable
instances plus URI-missing numeric fallback and later URI attachment. Model scenarios verify successful and
partial proposals, manual fallback after failure or timeout, durable exhaustion,
reload persistence, source-field privacy, and no duplicate event or publication
work.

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

## Opt-In Model Compatibility Evaluation

`npm run evaluate:model --workspace @lucky-mastodon/web` is an explicit hoster
check, not an ordinary test, coverage input, system-test step, or CI command. It
contacts the model service selected by the current `LLM_*` environment values,
so run it only after reviewing the endpoint, model, credential, and hoster
privacy declaration.

The evaluator loads exactly ten versioned, project-owned synthetic `zh-CN`
cases and imports the same prompt builder, structured-output schema, compatible
adapter, and semantic filter used in production. Cases cover full and partial
facts, content warnings, relative and explicit deadlines, stated timezones,
prompt injection, absent or ambiguous values, unsupported zones, invalid
limits, and past deadlines. No production post history or recruited-user data
is used.

The command reports only the configured model identifier, prompt/schema/fixture
versions, aggregate accepted-field and omitted-field scores, and failing case
IDs. It passes when accepted clear supported values score at least 90% and all
expected absent, ambiguous, unsupported, or invalid values remain omitted. It
exits nonzero otherwise and never persists or prints prompts, completions,
tokens, source text, or per-case generated content. This check provides a
repeatable compatibility gate for one hoster-selected model and production
prompt combination; it is not monitoring or a claim about all real-world posts.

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
- Versioned synthetic model-evaluation inputs live under
  `tests/fixtures/`; the web-owned evaluator consumes them without turning them
  into runtime package exports.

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
artifacts remain Git-ignored. Logs and artifacts are scanned to reject OAuth
callback fragments, authorization codes or state, fixture credentials, target
content, candidate handles or actor URIs, and organizer block fixtures. CI
artifacts must not expose secrets, authorization material, private-event
content, or reusable tokens.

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
npm run dev:system          # Interactive isolated stack; manual inspection only
npm run evaluate:model --workspace @lucky-mastodon/web
                            # Explicit live configured-model check; not CI
```

GitHub Actions configuration remains deferred. The future workflow must invoke
the same check-only commands rather than introducing a separate test contract.

## Live Compatibility Validation

Real Mastodon compatibility remains outside deterministic CI. The initial
favorite lifecycle completed controlled two-origin staging validation on
2026-07-23. The exercise covered creation, OAuth and confirmation on both origin
placements, fully qualified display, least-privilege configured-origin scopes,
invalid-token renewal through freeze, favorite collection, result publication,
issuer-bound revocation, ciphertext deletion, and verified randomness from the
pinned Quicknet chain.

The separately authorized 2026-07-25 staging exercise then passed favorite,
boost, reply, and inclusive-OR behavior across both organizer-origin
relationships. It covered the rendered OR wording, single-source qualification,
cross-source deduplication, fixed exclusions, result publication, and
reply-content privacy. These live checks are not performed by `test:all`; the
deterministic suite remains authoritative for repeatable configured/dynamic
connection provisioning, PKCE, exact actor/status resolution, organizer blocks,
wrong-account and replay refusal, unsafe destinations, redirect rejection,
malformed metadata, denial, and outages. Content-free evidence is tracked in
`doc/validation/remote-organizers.md` and the feature quickstart.

Live validation uses dedicated test accounts and protected credentials. It does
not replace deterministic unit, integration, or Compose system coverage.

## Core-Path Verification Status

The modular TypeScript system harness owns Compose environment isolation, the
fresh baseline migration, operational assertions, Playwright, destructive
lifecycle checks, content-safe diagnostics, and teardown. Its E2E flow verifies
the public favorite, boost, reply, and inclusive-OR lifecycle through production
web and Worker containers under representative organizer-origin placements.
Manual staging validation covers favorite, boost, reply, and inclusive-OR
behavior across two live organizer-origin relationships and the pinned,
verified Quicknet chain.
