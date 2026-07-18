# Tasks: Public Giveaway Core Path

**Input**: Design documents from `specs/001-public-giveaway-core/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Required. Every block below has automated tests and a git gate before the next block starts.

**Organization**: Work is grouped into large delivery blocks with clean ownership boundaries. User-story labels are retained for traceability to the Speckit spec.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel with other tasks in the same block after that block's prerequisites are satisfied.
- **[Story]**: Maps story tasks to `US1`, `US2`, or `US3` from [spec.md](spec.md).
- **Git Gate**: Each block ends with a validation-and-commit task. Do not start the next block until the gate passes.

---

## Phase 1: Block 0 - Workspace Wiring and Test Harness Setup

**Purpose**: Prepare dependencies, environment contracts, and deterministic fake-service surfaces without implementing product behavior.

**Boundary**: May touch root configuration, package manifests, external fake composition, and feature documentation. Must not add product tables or user-facing giveaway routes yet.

- [X] T001 Add `masto` only to `apps/worker/package.json` and `package-lock.json`; document that OAuth, session cookies, token generation, token digests, and credential encryption use built-in Web/Node APIs, with no new runtime dependencies in `apps/web/package.json` or `packages/mastodon/package.json`
- [X] T002 [P] Add core-path environment placeholders and test defaults in `.env.example`, `tests/compose/validation.env`, `compose.yaml`, and `compose.test.yaml`
- [X] T003 [P] Add deterministic Mastodon and drand-compatible fake scenario scaffolding in `tests/fakes/external/src/mastodon/`, `tests/fakes/external/src/randomness/`, and `tests/fakes/external/src/app.ts`
- [X] T004 [P] Add empty feature-owned localization namespaces for web and Worker copy in `packages/i18n/messages/zh-CN/web.json`, `packages/i18n/messages/zh-CN/worker.json`, `packages/i18n/src/web.ts`, and `packages/i18n/src/worker.ts`
- [X] T005 [P] Keep setup assumptions aligned in `specs/001-public-giveaway-core/quickstart.md` and relevant repository guidance files
- [X] T006 Run Block 0 gate from `C:/Users/meow/Documents/lucky-mastodon`: `npm test`, `npm run test:static`; fix failures, inspect `git status`, and commit only Block 0 files

---

## Phase 2: Block 1 - Domain and Persistence Foundation

**Purpose**: Establish the durable data model, state transitions, repository contracts, token/session primitives, and deterministic domain rules shared by all stories.

**Boundary**: May touch `packages/domain`, `packages/db`, shared test files, and minimal server-only helpers. Must not start Mastodon streaming, OAuth pages, public pages, or Worker business loops.

**Independent Test**: Domain unit tests and PostgreSQL integration tests prove lifecycle validation, uniqueness, token/link safety, durable task semantics, immutable snapshots, and no-redraw invariants.

### Tests for Block 1

- [X] T007 [P] Add domain unit tests for event states, deadline validation, winner count validation, candidate deduplication, published candidate ordering, snapshot digest inputs, application-version draw rule labeling, deterministic selection, and no-redraw behavior in `packages/domain/src/public-giveaway-core.unit.test.ts`
- [X] T008 [P] Add PostgreSQL integration tests for product migrations, unique target-post events, creation-link token digests, event authorization committed only with created events, durable task leases, snapshot rows, randomness rows, and result rows in `packages/db/test/public-giveaway-core.integration.test.ts`
- [X] T009 [P] Add repository unit tests for token digesting, token expiry, encrypted credential envelopes, and session references in `packages/db/src/public-giveaway-security.unit.test.ts`

### Implementation for Block 1

- [X] T010 Implement framework-neutral public giveaway entities, state transitions, structured result codes, published candidate ordering, candidate snapshot digest inputs, application-version draw rule labeling, and deterministic winner selection exports in `packages/domain/src/index.ts` and `packages/domain/src/public-giveaway-core.ts`
- [X] T011 Implement Drizzle schema, migrations, and migration metadata for all core entities in `packages/db/src/schema.ts` and `packages/db/drizzle/`
- [X] T012 Implement repositories for accounts, target posts, inbound notifications, creation links, sessions, event authorization references, public giveaways, snapshots, randomness, results, publications, and durable tasks in `packages/db/src/public-giveaway-repositories.ts` and `packages/db/src/index.ts`
- [X] T013 Implement server-only token digest, credential envelope, and session-reference persistence helpers in `packages/db/src/public-giveaway-security.ts`
- [X] T014 Run Block 1 gate from `C:/Users/meow/Documents/lucky-mastodon`: `npm test`, `npm run test:integration`, `npm run test:static`; fix failures, inspect `git status`, and commit only Block 1 files

---

## Phase 3: Block 2 - User Story 1 Ingestion, Creation Link, OAuth, and Manual Confirmation

**Goal**: A same-instance organizer can mention the Bot, receive a direct organizer-only creation link, authorize as the target-post author, manually confirm the giveaway, and get an active event notification.

**Boundary**: May touch Worker ingestion/task composition, Mastodon shared contracts, web OAuth/create routes, confirmation UI, i18n copy, and fake service scenarios. Must not implement candidate freezing, drawing, or final public result details yet.

**Independent Test**: A controlled fake mention produces exactly one creation link; the web flow authorizes the organizer, validates manual form input, creates the active event, schedules close work, and publishes the event notification.

### Tests for User Story 1 - Creation

- [X] T015 [P] [US1] Add Mastodon boundary unit tests for mention normalization, visibility filtering, same-instance organizer classification, direct reply publication requests, event/result publication requests preserving target public/unlisted visibility, and idempotency keys in `packages/mastodon/src/public-giveaway-core.unit.test.ts`
- [X] T016 [P] [US1] Add Worker unit tests for `process_mention_notification`, `publish_creation_link`, and `publish_event_notification` task handlers in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`
- [X] T017 [P] [US1] Add web node tests for creation-token loading, OAuth start/callback behavior without pre-event credential persistence, localized recoverable OAuth/authorization failure, author mismatch handling, and confirmation action validation in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`
- [X] T018 [P] [US1] Add web component tests for the manual confirmation form pending, validation, accessibility, and input-preservation states in `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`
- [X] T019 [P] [US1] Add fake-service tests for supported public/unlisted mentions, OAuth success, OAuth author mismatch, and publication capture in `tests/fakes/external/src/mastodon/public-giveaway-core.unit.test.ts`

### Implementation for User Story 1 - Creation

- [X] T020 [US1] Implement project-owned Mastodon DTOs, account/status normalization, OAuth result contracts, mention classification, publication request contracts that preserve target public/unlisted visibility, and error classification in `packages/mastodon/src/index.ts` and `packages/mastodon/src/public-giveaway-core.ts`
- [X] T021 [US1] Implement deterministic Mastodon fake endpoints, scenario store, notification stream hooks, OAuth endpoints, and publication capture in `tests/fakes/external/src/mastodon/` and `tests/fakes/external/src/app.ts`
- [X] T022 [US1] Implement Worker composition for notification ingestion, durable task polling, `process_mention_notification`, direct creation-link publication, and event notification publication matching target public/unlisted visibility in `apps/worker/src/index.ts`, `apps/worker/src/mastodon/`, and `apps/worker/src/tasks/`
- [X] T023 [US1] Implement web OAuth start/callback route handlers, server-side session flow, creation-link page loader, and confirmation Server Action that commits event authorization only with event creation in `apps/web/app/api/auth/mastodon/`, `apps/web/app/[locale]/create/[token]/`, and `apps/web/app/[locale]/create/[token]/actions.ts`
- [X] T024 [US1] Implement confirmation form UI and localized user feedback in `apps/web/components/public-giveaway/confirmation-form.tsx`, `packages/i18n/messages/zh-CN/web.json`, and `packages/i18n/messages/zh-CN/worker.json`
- [X] T025 [US1] Run Block 2 gate from `C:/Users/meow/Documents/lucky-mastodon`: `npm test`, `npm run test:integration`, `npm run test:static`; fix failures, inspect `git status`, and commit only Block 2 files

---

## Phase 4: Block 3 - User Story 1 Freeze, Draw, and Result Publication

**Goal**: After the deadline, the Worker freezes favorite candidates, applies organizer block exclusions, handles zero/everyone-wins/randomized outcomes, stores immutable reproducibility material, and publishes the localized result.

**Boundary**: May touch Worker lifecycle tasks, Mastodon REST/randomness boundaries, candidate/result persistence, i18n result messages, and deterministic fake scenarios. Must not broaden eligibility beyond favorite-only or add edit/cancel behavior.

**Independent Test**: Task-level tests prove candidate collection, block exclusion, snapshot immutability, candidate limit failure, public randomness locking, deterministic winner selection, result publication preserving target visibility, no-redraw after publication failure, and one representative post-creation external-service failure that moves the event to `failed` with a structured `failureCode`.

### Tests for User Story 1 - Freeze and Result

- [X] T026 [P] [US1] Add domain unit tests for zero-candidate, everyone-wins, greater-than-winner, candidate-limit, blocked-account exclusion, snapshot immutability, randomness-required, and no-redraw cases in `packages/domain/src/public-giveaway-result.unit.test.ts`
- [X] T027 [P] [US1] Add Worker unit tests for `close_public_giveaway`, `freeze_favorite_candidates`, `wait_public_randomness`, `publish_result_notification` preserving target visibility, and representative post-creation external-service failure-to-`failed` behavior with a structured `failureCode` in `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`
- [X] T028 [P] [US1] Add PostgreSQL integration tests for freeze resume cursors, candidate uniqueness, blocked-account exclusion persistence, randomness immutability, result uniqueness, and event `failed` state with structured `failureCode` persistence in `packages/db/test/public-giveaway-result.integration.test.ts`
- [X] T029 [P] [US1] Add fake-service tests for favorite pagination, organizer block data, candidate-count scenarios, drand-compatible round locking/value retrieval, publication failure, and one representative post-creation external failure scenario in `tests/fakes/external/src/randomness/public-giveaway-core.unit.test.ts` and `tests/fakes/external/src/mastodon/public-giveaway-result.unit.test.ts`

### Implementation for User Story 1 - Freeze and Result

- [X] T030 [US1] Implement favorite collection, block exclusion policy, candidate snapshot construction, canonical candidate ordering, digest calculation, application-version draw rule labeling, candidate-count handling, and result determination in `packages/domain/src/public-giveaway-core.ts`
- [X] T031 [US1] Implement repository operations for resumable freeze pages, immutable candidates, snapshot digest storage, randomness records, result records, winner rows, and atomic event `failed` state with structured `failureCode` persistence in `packages/db/src/public-giveaway-repositories.ts`
- [X] T032 [US1] Implement Mastodon REST adapter contracts for target-post read, favorite pagination, organizer block reads, and status publication in `packages/mastodon/src/public-giveaway-core.ts`
- [X] T033 [US1] Implement drand-compatible randomness boundary in `apps/worker/src/randomness/`, add `drand-client` to `apps/worker/package.json` and `package-lock.json` if needed for verification/failover, and implement deterministic fake randomness endpoints in `tests/fakes/external/src/randomness/`
- [X] T034 [US1] Implement Worker deadline, freeze, randomness, result publication matching target visibility, and post-creation external-failure-to-`failed` task handling with structured `failureCode` in `apps/worker/src/tasks/`
- [X] T035 [US1] Add localized result, no-winner, everyone-wins, and structured event-failure Bot messages in `packages/i18n/messages/zh-CN/worker.json`
- [X] T036 [US1] Run Block 3 gate from `C:/Users/meow/Documents/lucky-mastodon`: `npm test`, `npm run test:integration`, `npm run test:static`; fix failures, inspect `git status`, and commit only Block 3 files

---

## Phase 5: Block 4 - User Story 2 Public Details and Reproducibility Page

**Goal**: Anyone can inspect a mobile-first, foldable public event timeline while active without live candidates, and after drawing with stage-owned reproducibility material.

**Boundary**: May touch public web routes, read-only query services, details components, localization, and accessibility tests. Must not expose authorization material, creation-link secrets, task internals, or private organizer data.

**Independent Test**: Page tests prove timeline ordering, disclosure accessibility, active/drawing privacy, completed-stage ownership, and failure redaction using persisted fixtures without requiring live external services.

### Tests for User Story 2

- [X] T037 [P] [US2] Add web node tests for public timeline loading, missing public IDs, `ongoing`/`drawing` candidate hiding, completed stage ownership, future entry compatibility, and failure-state redaction in `apps/web/app/[locale]/giveaways/[publicId]/public-details.unit.test.ts`
- [X] T038 [P] [US2] Add component tests for mobile timeline accessibility, independently foldable default-expanded disclosures, minimal header, full `event-start`, frozen-only ordered candidates, result-only randomness/winners, published-toot link, and no verification footer in `apps/web/components/public-giveaway/public-details.component.test.tsx`
- [X] T039 [P] [US2] Add unit and PostgreSQL integration tests for chronological public timeline projections and queries, exactly one current/terminal stage, completed-stage ordering, stage-owned data, future entry compatibility, visibility filtering, and redaction boundaries in `packages/db/src/public-giveaway-read-model.unit.test.ts` and `packages/db/test/public-giveaway-core.integration.test.ts`

### Implementation for User Story 2

- [X] T040 [US2] Implement public timeline read-model queries for `event-start`, `ongoing`, `drawing`, `frozen`, `result`, `published`, and `failed`, with reserved `event-update`/`canceled` contracts and stage-owned redaction in `packages/db/src/public-giveaway-read-model.ts` and `packages/db/src/index.ts`
- [X] T041 [US2] Implement public details route, metadata, loading/error states, and server-side read composition in `apps/web/app/[locale]/giveaways/[publicId]/page.tsx` and `apps/web/app/[locale]/giveaways/[publicId]/loading.tsx`
- [X] T042 [US2] Implement the mobile-first public timeline with minimal brand/target header and independently foldable default-expanded disclosures: full event start, frozen-only ordered candidates/digest, result-only randomness/rule/winners, published-toot completion, ongoing/drawing privacy, and redacted terminal failure in `apps/web/components/public-giveaway/public-details.tsx`
- [X] T043 [US2] Add localized public details page messages in `packages/i18n/messages/zh-CN/web.json`
- [X] T044 [US2] Run the one-time disposable Compose/integrated-browser page gate at 1440x1000 and 390x844, then run `npm test`, `npm run test:integration`, and `npm run test:static` from `C:/Users/meow/Documents/lucky-mastodon`; fix failures, clean up test resources, inspect `git status`, and commit only Block 4 files

---

## Phase 6: Block 5 - User Story 3 Reusable Unsupported Feedback

**Goal**: Unsupported paths stay explicit and localized without pretending deferred final-spec behavior is implemented.

**Boundary**: May touch reusable feedback contracts, Worker feedback tasks, web validation feedback, fake unsupported scenarios, and i18n. Must not implement private events, remote organizers, boost rules, editing, cancellation, or LLM parsing.

**Independent Test**: Unsupported private/direct/remote/boost/edit/cancel/LLM paths do not create events and produce stable localized feedback through the reusable Bot feedback pattern where applicable.

### Tests for User Story 3

- [X] T045 [P] [US3] Add domain unit tests for unsupported feedback codes and deferred capability classifications in `packages/domain/src/public-giveaway-feedback.unit.test.ts`
- [X] T046 [P] [US3] Add Worker unit tests for reusable Bot unsupported feedback publication and idempotency in `apps/worker/src/tasks/public-giveaway-feedback.unit.test.ts`
- [X] T047 [P] [US3] Add web tests proving no LLM controls, no boost options, no edit/cancel actions, and localized unsupported validation in `apps/web/app/[locale]/create/[token]/unsupported-options.unit.test.ts`
- [X] T048 [P] [US3] Add fake-service tests for private mention, direct mention, and remote organizer unsupported scenarios in `tests/fakes/external/src/mastodon/public-giveaway-unsupported.unit.test.ts`

### Implementation for User Story 3

- [X] T049 [US3] Implement reusable unsupported/failure feedback codes and message selection contracts in `packages/domain/src/public-giveaway-feedback.ts` and `packages/domain/src/index.ts`
- [X] T050 [US3] Implement Worker reusable Bot feedback renderer and `publish_unsupported_feedback` task integration in `apps/worker/src/tasks/public-giveaway-feedback.ts`
- [X] T051 [US3] Integrate unsupported private/direct/remote mention handling into Worker ingestion without creating events in `apps/worker/src/tasks/public-giveaway-creation.ts`
- [X] T052 [US3] Enforce no LLM, no boost, no edit, and no cancel controls in the web confirmation flow in `apps/web/app/[locale]/create/[token]/page.tsx` and `apps/web/components/public-giveaway/confirmation-form.tsx`
- [X] T053 [US3] Add localized unsupported feedback messages for web and Worker surfaces in `packages/i18n/messages/zh-CN/web.json` and `packages/i18n/messages/zh-CN/worker.json`
- [X] T054 [US3] Run Block 5 gate from `C:/Users/meow/Documents/lucky-mastodon`: `npm test`, `npm run test:integration`, `npm run test:static`; fix failures, inspect `git status`, and commit only Block 5 files

---

## Phase 7: Block 6 - Core System E2E, Documentation, and Release Gate

**Purpose**: Prove the complete core path through production containers and update operational/contributor documentation for the implemented behavior.

**Boundary**: May touch repository-level system harness, Playwright tests, fake scenario orchestration, docs, and final validation. Must not add a manual deployment script or live-service test.

- [X] T055 [P] Add deterministic core-path scenario orchestration for supported mention through result publication in `tests/compose/`, `tests/fakes/external/src/mastodon/`, and `tests/fakes/external/src/randomness/`
- [X] T056 [P] Add Playwright E2E coverage for supported public mention, creation link, OAuth, manual confirmation, target visibility preserved by event/result notifications, active details privacy, frozen details reproducibility, and result notification in `tests/e2e/public-giveaway-core.spec.ts`
- [X] T057 [P] Replace or retire scaffold-only E2E expectations that conflict with the product path in `tests/e2e/home.spec.ts`
- [X] T058 [P] Update feature-relevant documentation and agent guidance in `README.md`, `AGENTS.md`, `apps/web/AGENTS.md`, `apps/worker/AGENTS.md`, `packages/AGENTS.md`, `packages/i18n/AGENTS.md`, `doc/testing.md`, and `doc/operations/compose.md`
- [X] T059 Run final release gate from `C:/Users/meow/Documents/lucky-mastodon`: `npm run test:all`; fix failures, inspect `git status`, and commit only Block 6 files

---

## Dependencies & Execution Order

### Block Dependencies

- **Block 0**: No dependencies. Prepares dependencies, environment contracts, localization skeletons, and fake-service structure.
- **Block 1**: Depends on Block 0. Blocks all user-story implementation because persistence and domain contracts are shared.
- **Block 2**: Depends on Block 1. Delivers the first half of US1: mention to active event.
- **Block 3**: Depends on Block 2. Completes US1: deadline to frozen result publication.
- **Block 4**: Depends on Blocks 1 and 3. Delivers US2 read-only public details from persisted event data.
- **Block 5**: Depends on Blocks 1 and 2. Delivers US3 reusable unsupported feedback; can run after Block 2 and before or beside Block 4 if there is no file conflict.
- **Block 6**: Depends on Blocks 2, 3, 4, and 5. Proves the complete core path and updates release-facing documentation.

### User Story Dependencies

- **US1 Complete a Public Favorite Giveaway**: Blocks 2 and 3 after the foundation. This is the MVP path.
- **US2 Inspect a Public Giveaway Result**: Block 4 after result data exists.
- **US3 Keep Unsupported Paths Explicitly Outside the Core Path**: Block 5 after creation ingestion and feedback foundations exist.

### Git Gate Rules

- Each block must end with its gate task passing before the block is committed.
- Gate commits should include only files intentionally changed by that block.
- Do not merge unrelated user edits into a block commit.
- If a gate fails, fix the block before starting the next block.
- The final Block 6 gate must pass `npm run test:all`.

---

## Parallel Opportunities

- Block 0 parallel: T002, T003, T004, and T005 can run after T001 dependency choices are known.
- Block 1 parallel: T007, T008, and T009 can be written together before T010-T013 implementation.
- Block 2 parallel: T015-T019 can be written together; T020-T024 then divide by workspace ownership.
- Block 3 parallel: T026-T029 can be written together; T030-T035 then divide by domain/db/mastodon/worker/i18n ownership.
- Block 4 parallel: T037-T039 can be written together; T040-T043 divide by db/web/i18n ownership.
- Block 5 parallel: T045-T048 can be written together; T049-T053 divide by domain/worker/web/i18n/fake ownership.
- Block 6 parallel: T055-T058 can run in parallel once all story blocks are complete.

## Parallel Example: Block 2

```text
Task: "Add Mastodon boundary unit tests in packages/mastodon/src/public-giveaway-core.unit.test.ts"
Task: "Add Worker creation task tests in apps/worker/src/tasks/public-giveaway-creation.unit.test.ts"
Task: "Add web creation flow tests in apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts"
Task: "Add fake-service creation tests in tests/fakes/external/src/mastodon/public-giveaway-core.unit.test.ts"
```

## Parallel Example: Block 3

```text
Task: "Implement result domain rules in packages/domain/src/public-giveaway-core.ts"
Task: "Implement result repositories in packages/db/src/public-giveaway-repositories.ts"
Task: "Implement Worker result tasks in apps/worker/src/tasks/"
Task: "Implement fake randomness endpoints in tests/fakes/external/src/randomness/"
```

---

## Implementation Strategy

### MVP First

1. Complete Block 0 and Block 1.
2. Complete Block 2 and Block 3 for US1.
3. Stop and validate with Block 3 gate before adding read-only details polish or unsupported-path breadth.

### Full Core Function Path

1. Add Block 4 so public details expose active privacy and full reproducibility material.
2. Add Block 5 so deferred paths fail clearly through reusable localized feedback.
3. Add Block 6 so the complete path is covered by production-container E2E and documentation.

### Working Discipline

- Write test tasks first inside each block and confirm they fail for the intended missing behavior.
- Keep app/package boundaries aligned with `AGENTS.md` and component guides.
- Preserve user-visible copy in `packages/i18n/messages/zh-CN/`.
- Keep task payloads free of plaintext tokens and sensitive OAuth callback data.
- Do not add live-service calls to automated tests.
- Do not add a manual deployment script or manual testing script for this feature.
