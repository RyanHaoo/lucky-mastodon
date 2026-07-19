# Tasks: Assisted Public Giveaway Creation

**Input**: Design documents from `specs/002-assisted-giveaway-creation/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`,
`contracts/`, and `quickstart.md`

**Tests**: Tests are required by the feature specification and constitution.
Write each behavior test before its corresponding implementation and verify it
fails for the intended reason.

**Organization**: Tasks are grouped by user story so the manual MVP, timezone
experience, and optional AI assistance can be implemented and verified as
separate increments.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel because it uses separate files and has no unmet
  dependency on another marked task.
- **[Story]**: Maps implementation work to US1, US2, or US3.
- Every task names the exact repository path it changes or validates.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the web-owned libraries and UI source needed by the manual and
timezone increments without introducing a second application or package.

- [X] T001 Add Luxon 3.7.2 and its matching type package to `apps/web/package.json` and update the single workspace lock in `package-lock.json`
- [X] T002 Add the owned shadcn/Radix controlled Combobox primitive in `apps/web/components/ui/combobox.tsx`

---

## Phase 2: Foundational Timezone Semantics

**Purpose**: Establish the one timezone and civil-time authority shared by
manual confirmation, the selector, and AI deadline proposals.

**Critical**: US1, US2, and US3 deadline work must use this foundation rather
than introduce independent timezone parsing.

- [X] T003 [P] Write failing catalog, offset-formatting, strict calendar, five-minute-boundary, DST-gap, DST-overlap, half-hour, and quarter-hour tests in `apps/web/lib/timezones.unit.test.ts`
- [X] T004 [P] Write failing CLDR coverage, deterministic fallback, catalog-shape, and public-accessor tests in `packages/i18n/src/catalogs.unit.test.ts`
- [X] T005 Implement the version-pinned `zh-CN` exemplar-city map in `packages/i18n/src/timezones/zh-CN-exemplar-cities.ts` and export its framework-neutral accessor from `packages/i18n/src/web.ts`
- [X] T006 Record the pinned CLDR release, source path, extraction procedure, SPDX `Unicode-3.0`, and required notice in `packages/i18n/THIRD_PARTY_NOTICES.md` and attribution maintenance rules in `packages/i18n/AGENTS.md`
- [X] T007 Implement the supported region-aware IANA catalog, offset-first labels, deterministic sorting/search data, and strict Luxon wall-time resolver in `apps/web/lib/timezones.ts`

**Checkpoint**: One tested helper now owns supported timezone membership,
deadline resolution, DST rejection, and preview offsets.

---

## Phase 3: User Story 1 — Confirm a Giveaway in a Clear Form (Priority: P1) MVP

**Goal**: Deliver a complete manual public/unlisted creation form with explicit
favorite/star selection, authoritative validation, accessible recovery, exact
deadline preview, and transactional idempotency.

**Independent Test**: Open an authorized link without using AI, correct invalid
fields without losing the draft, explicitly select favorite/star, confirm, and
reach one public giveaway. Concurrent or lost-response retries must return that
same giveaway and create no duplicate authorization or durable work.

### Tests for User Story 1

- [X] T008 [P] [US1] Write failing concurrent confirmation, changed-payload post-commit retry, and orphaned-used-link integrity tests proving one `created`, one `already_created`, the original stored values, one giveaway, one authorization, and one copy of each durable task in `packages/db/test/public-giveaway-core.integration.test.ts`
- [X] T009 [P] [US1] Write failing authoritative validation and result-contract tests for title length/default, winner range, eligibility allowlist, timezone membership, strict deadline, used-link recovery with changed retry values ignored after pending-grant deletion, orphaned-used-link integrity failure, and credential exclusion in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`
- [X] T010 [P] [US1] Write failing component tests for blank required fields, the unselected one-option eligibility list, preserved input, exact preview, field summary/focus, confirmation pending feedback visible within one second, scoped pending state, both success kinds, and mobile accessibility in `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`
- [X] T011 [P] [US1] Add failing catalog-shape assertions for all manual-form labels, validation messages, inherited visibility, pending state, and created/already-created success copy in `packages/i18n/src/catalogs.unit.test.ts`

### Implementation for User Story 1

- [X] T012 [US1] Refactor the confirmation transaction in `packages/db/src/public-giveaway-repositories.ts` to lock by protected link identity even when used, ignore retry payload and credentials on `already_created`, return the stored event without credentials, and fail integrity checks for an orphaned used link
- [X] T013 [US1] Implement explicit confirmation inputs, server-owned `favorite_only` allowlisting, authoritative form validation, first-creation pending-grant requirements, and used-link organizer-session recovery without requiring a deleted grant in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [X] T014 [US1] Map validation, `created`, `already_created`, invalid-link, integrity, and event-creation results through the Server Action in `apps/web/app/[locale]/create/[token]/actions.ts`
- [X] T015 [P] [US1] Add localized manual fields, one-option eligibility, deadline preview, validation, pending, and both idempotent-success messages in `packages/i18n/messages/zh-CN/web.json`
- [X] T016 [US1] Implement the controlled manual draft, optional title, blank deadline/winner/eligibility state, explicit favorite/star selector, and value-preserving validation rendering in `apps/web/components/public-giveaway/confirmation-form.tsx`
- [X] T017 [US1] Add exact deadline preview, validation-summary focus recovery, scoped confirmation pending state, non-color cues, responsive layout, and same-URL handling for both success kinds in `apps/web/components/public-giveaway/confirmation-form.tsx`
- [X] T018 [US1] Compose target post, organizer, immutable visibility, supported form options, and public success destination on the authorized page in `apps/web/app/[locale]/create/[token]/page.tsx`

### Post-Implementation Convergence for User Story 1

- [X] T019 [US1] Extend the manual browser journey with validation correction, explicit favorite selection, successful confirmation, and the same public destination for `created` and `already_created` results in `tests/e2e/public-giveaway-core.spec.ts`

**Checkpoint**: Setup + Foundation + US1 is the deployable MVP. Manual creation
works without any model-service configuration.

---

## Phase 4: User Story 2 — Start with the Correct Timezone (Priority: P2)

**Goal**: Replace arbitrary timezone text with a searchable offset-first control
that starts from the browser timezone or a disclosed Shanghai fallback and
preserves organizer intent.

**Independent Test**: Exercise supported, unsupported, absent, and changing
browser timezone values; search by offset and localized place; select with the
keyboard; and verify deadline-specific offsets and DST rejection.

### Tests for User Story 2

- [X] T020 [P] [US2] Write failing keyboard, filtering, controlled-value, arbitrary-text rejection, result announcement, invalid-state, and mobile-popover tests in `apps/web/components/public-giveaway/timezone-combobox.component.test.tsx`
- [X] T021 [P] [US2] Write failing browser-detection, `Asia/Shanghai` fallback, one-shot initialization, manual-precedence, and deadline-specific option-label tests in `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`
- [X] T022 [US2] Extend failing timezone utility tests for full supported-zone coverage, offset/city/generic/IANA search keys, deterministic ordering, obsolete aliases, and selection preservation in `apps/web/lib/timezones.unit.test.ts`

### Implementation for User Story 2

- [X] T023 [P] [US2] Implement the controlled offset-first searchable selector over the owned primitive in `apps/web/components/public-giveaway/timezone-combobox.tsx`
- [X] T024 [P] [US2] Add localized timezone search, fallback, option qualifier, result count, help, and validation copy in `packages/i18n/messages/zh-CN/web.json`
- [X] T025 [US2] Integrate one-shot browser detection, automatic/organizer provenance, fallback disclosure, deadline-relative option labels, and protected manual selection in `apps/web/components/public-giveaway/confirmation-form.tsx`
- [X] T026 [US2] Supply the complete server-supported timezone catalog and fallback state from `apps/web/app/[locale]/create/[token]/page.tsx`

### Post-Implementation Convergence for User Story 2

- [X] T027 [US2] Add browser-context timezone, keyboard search/selection, fallback, DST preview, free-text rejection, and mobile containment coverage in `tests/e2e/public-giveaway-core.spec.ts`

**Checkpoint**: The timezone experience is independently component-testable and
integrates on top of the manual MVP without requiring AI assistance.

---

## Phase 5: User Story 3 — Request AI-Assisted Form Filling (Priority: P3)

**Goal**: Add explicit, privacy-disclosed, bounded AI prefilling that proposes
only allowlisted fields, preserves organizer edits, and always leaves manual
confirmation authoritative.

**Independent Test**: Drive a deterministic compatible fake through complete,
partial, ambiguous, malformed, failed, delayed, and exhausted outcomes; verify
the permitted prompt envelope, durable attempt count, field provenance, merge
precedence, timeout suppression, and manual fallback.

### AI Dependencies and Source-Snapshot Tests

- [X] T028 [US3] Add AI SDK Core and `@ai-sdk/openai-compatible` to `apps/web/package.json` and update `package-lock.json` without adding a provider-native SDK, AI React package, or hosted gateway
- [X] T029 [P] [US3] Write failing DTO and normalization tests for Mastodon `spoiler_text` and `created_at` in `packages/mastodon/src/public-giveaway-core.unit.test.ts`
- [X] T030 [P] [US3] Write failing Worker adapter mapping tests for content warnings and publication instants in `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`
- [X] T031 [P] [US3] Write failing Worker task tests for complete target-post snapshot persistence and invalid publication timestamps in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`
- [X] T032 [P] [US3] Write failing PostgreSQL tests for snapshot defaults, nullable legacy publication time, non-negative attempt counts, atomic concurrent reservations, consumed failures, configured limits, over-limit no-op behavior, and persisted creation-link attempt projections across reloads in `packages/db/test/public-giveaway-core.integration.test.ts`
- [X] T033 [P] [US3] Write failing fake-Mastodon fixture assertions for content warnings and publication timestamps in `tests/fakes/external/src/mastodon/public-giveaway-core.unit.test.ts`

### Source Snapshot and Durable Accounting Implementation

- [X] T034 [P] [US3] Extend the shared status DTO and normalized creation result with content warning and publication instant in `packages/mastodon/src/public-giveaway-core.ts`
- [X] T035 [US3] Map the new shared status fields from Masto.js in `apps/worker/src/mastodon/masto-worker-adapter.ts`
- [X] T036 [P] [US3] Add target-post snapshot fields and the checked attempt counter to `packages/db/src/schema.ts`, then generate `packages/db/drizzle/0002_assisted_giveaway_creation.sql`, `packages/db/drizzle/meta/0002_snapshot.json`, and `packages/db/drizzle/meta/_journal.json`
- [X] T037 [US3] Implement atomic `reserveAiAssistanceAttempt` classification and remaining-attempt results, then expose the persisted attempt count through the creation-link read projection in `packages/db/src/public-giveaway-repositories.ts`
- [X] T038 [US3] Persist the complete normalized snapshot while preserving nullable legacy publication semantics in `apps/worker/src/tasks/public-giveaway-creation.ts`
- [X] T039 [US3] Add deterministic warning/publication fixture data in `tests/fakes/external/src/mastodon/scenario-store.ts`

### Configuration, Model Adapter, and Fake Tests

- [X] T040 [P] [US3] Write failing fail-closed configuration tests for endpoint/token/model/attestation, defaults `5` and `15000`, numeric validation, absolute endpoint URLs, rejected userinfo/fragments, HTTPS outside loopback or hoster-private HTTP, secret isolation, and optional web health in `apps/web/lib/public-giveaway-runtime.unit.test.ts`
- [X] T041 [P] [US3] Write failing model-adapter tests for the exact two-section prompt, media/credential exclusion, structured schema, prompt/schema versions, one request with zero retries, disabled telemetry/tools/streaming, redirect rejection, timeout, semantic filtering, and safe error mapping in `apps/web/lib/model-service.unit.test.ts`
- [X] T042 [P] [US3] Write failing complete, partial, empty, malformed, auth, rate-limit, rejection, server-failure, delay, envelope-validation, and non-retention fake tests in `tests/fakes/external/src/model/model-service.unit.test.ts`

### Configuration, Model Adapter, and Fake Implementation

- [X] T043 [P] [US3] Parse optional server-only model configuration with the absolute-URL, userinfo, fragment, HTTPS, loopback, and hoster-private HTTP rules, then expose only capability state, configured maximum requests, and timeout metadata in `apps/web/lib/public-giveaway-runtime.ts`
- [X] T044 [P] [US3] Implement the production prompt builder, versioned structured schema, compatible non-streaming adapter with redirects, telemetry, tools, and streaming disabled, local deadline semantics, output allowlist, and content-free diagnostics in `apps/web/lib/model-service.ts`
- [X] T045 [P] [US3] Implement counter-only deterministic response state without storing authorization or post text in `tests/fakes/external/src/model/scenario-store.ts`
- [X] T046 [US3] Implement the compatible `/chat/completions` and test-control routes in `tests/fakes/external/src/model/router.ts`
- [X] T047 [US3] Mount the model router in the external-fakes runtime without changing generic app composition in `tests/fakes/external/src/main.ts`

### Assistance Action and Draft-Merge Tests

- [X] T048 [P] [US3] Write failing assistance-flow tests for public and unlisted disclosure-before-transmission, validated client request IDs, every eligible field revision/provenance value, stored-source loading, empty source, timezone validation, attempt reservation order, persisted remaining attempts after reload, full/partial/empty/failure results, relative deadlines, limits, timeout, echoed merge metadata, unchanged inherited visibility, and safe serialization in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`
- [X] T049 [P] [US3] Write failing component tests for separate AI pending feedback visible within one second, field revisions/provenance, organizer precedence, timezone/deadline atomic merge, repeated requests, out-of-order results, client timeout, late suppression, visible markers, and no automatic submission in `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`
- [X] T050 [P] [US3] Add failing catalog assertions for disclosure, hoster declaration, capability states, provenance, partial/no-source/limit/timeout/provider failures, and retry copy in `packages/i18n/src/catalogs.unit.test.ts`

### Assistance Action and Draft-Merge Implementation

- [X] T051 [US3] Implement protected assistance orchestration with validated request ID and complete field revision/provenance metadata, disclosure-before-transport, stored-text normalization, persisted remaining-attempt assembly, reservation-before-transport, proposal filtering, local deadline resolution, echoed merge metadata, and project-owned result codes in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [X] T052 [US3] Add the explicit organizer-triggered assistance Server Action with validated disclosure/request/revision/provenance input and safe result serialization that echoes merge metadata in `apps/web/app/[locale]/create/[token]/actions.ts`
- [X] T053 [P] [US3] Add localized disclosure, hoster declaration, capability, provenance, partial/no-source/limit/timeout/provider failure, and retry copy in `packages/i18n/messages/zh-CN/web.json`
- [X] T054 [US3] Implement disclosure gating, revisioned draft state, field markers, cross-field timezone/deadline merge, scoped pending/results, retry, timeout, and late-response suppression in `apps/web/components/public-giveaway/confirmation-form.tsx`
- [X] T055 [US3] Load persisted per-link attempt usage through `loadCreationFlow` and surface enabled/not-configured/invalid capability, computed remaining attempts, and non-secret timeout without contacting the provider on page load or reload in `apps/web/app/[locale]/create/[token]/page.tsx`

### Ten-Case Model/Prompt Evaluation

- [X] T056 [P] [US3] Create exactly ten versioned synthetic `zh-CN` cases covering full/partial extraction, content warnings, absolute/relative deadlines, explicit zones, injection attempts, and absent/ambiguous/unsupported/invalid fields in `tests/fixtures/model-evaluation.zh-CN.json`
- [X] T057 [US3] Write failing evaluator tests for production prompt/schema reuse, model/prompt/schema/fixture identification, field-level scoring, threshold exit status, failing case IDs, and no raw-content persistence in `apps/web/scripts/evaluate-model.unit.test.ts`
- [X] T058 [US3] Implement the opt-in configured-model evaluator in `apps/web/scripts/evaluate-model.ts` and expose `evaluate:model` from `apps/web/package.json` without adding it to CI or ordinary test scripts

**Checkpoint**: AI assistance is optional, bounded, provider-neutral within the
compatible protocol, and independently testable without a live provider.

---

## Phase 6: Full-Stack Verification and Deployment Wiring

**Purpose**: Prove all selected stories together in the isolated production
container topology while preserving manual operation and liveness semantics.

- [X] T059 [P] Document safe model endpoint/token/model/attestation/limit/timeout placeholders and defaults in `.env.example` and `.env.staging.example`
- [X] T060 Pass model configuration only to web and add the private-network fake route without making it a health dependency in `compose.yaml` and `compose.test.yaml`
- [X] T061 Configure deterministic fake origin, non-secret fixture key, request limit, and short system timeout in `tests/compose/validation.env` and `tests/compose/context.ts`
- [X] T062 Add Compose assertions for web-only secrets, unchanged Worker/PostgreSQL environments, process-only healthchecks, and fake counters without retained content in `tests/compose/assertions.ts`
- [X] T063 Extend isolated orchestration for AI success, model failure/manual fallback, timeout/late response, sixth default attempt, concurrent confirmation, and withheld-response recovery in `tests/compose/run.ts`
- [X] T064 Extend the browser journey for public and unlisted disclosure-before-transmission, unchanged inherited visibility, provenance, explicit eligibility, sub-one-second confirmation and AI pending feedback, accessibility, mobile layout, failure recovery, timeout, limits, and same-event idempotency in `tests/e2e/public-giveaway-core.spec.ts`
- [X] T065 Run every static, unit, component, PostgreSQL integration, coverage, Compose-config, and system command in `specs/002-assisted-giveaway-creation/quickstart.md` and resolve all failures before documentation completion
- [X] T066 Run the opt-in `evaluate:model` command exposed by `apps/web/package.json` against the hoster-selected endpoint/model and production prompt/schema combination using `tests/fixtures/model-evaluation.zh-CN.json`, require SC-004's at-least-90% clear-field score and 100% absent/ambiguous/unsupported/invalid-field score across exactly ten synthetic cases, and verify it writes no prompt, completion, or report artifact

---

## Phase 7: Documentation and Release Gates

**Purpose**: Make implemented behavior, architecture, verification, and
self-hosted operation authoritative before changing roadmap status.

- [X] T067 [P] Update product intent, non-goals, and confirmed provider-neutral/privacy/idempotency trade-offs in `doc/init/prd.md`
- [X] T068 [P] Update authoritative public/unlisted creation behavior, eligibility selection, timezone UX, AI outcomes, limits, timeout, and retry recovery in `doc/init/spec.md`
- [X] T069 [P] Update runtime boundaries, source snapshots, database operations, compatible model adapter, transient draft state, and fake architecture in `doc/init/tech.md`
- [X] T070 [P] Document focused suites, ten-case opt-in evaluator, no-live-service automation, concurrent database checks, and isolated system coverage in `doc/testing.md`
- [X] T071 [P] Document hoster model configuration, zero-retention/no-training declaration, HTTPS/private-network guidance, secret-safe diagnostics, migrations, and failure inspection in `doc/operations/compose.md`
- [X] T072 [P] Update repository current-state and global workflow guidance in `AGENTS.md`
- [X] T073 [P] Update model-service, Server Action, form, and browser-test ownership guidance in `apps/web/AGENTS.md`
- [X] T074 [P] Update source-snapshot ingestion and long-running process ownership guidance in `apps/worker/AGENTS.md`
- [X] T075 [P] Update database, domain, Mastodon, and localization package ownership boundaries in `packages/AGENTS.md`
- [X] T076 Update the implemented-feature status and roadmap only after T065–T075 pass in `README.md`

---

## Dependencies and Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: Starts immediately.
- **Foundation (Phase 2)**: Depends on T001 for Luxon; blocks all deadline
  semantics.
- **US1 (Phase 3)**: Depends on Foundation and is the MVP critical path.
- **US2 (Phase 4)**: Catalog/control work can start after Foundation; form and
  browser integration depend on the US1 form shell.
- **US3 (Phase 5)**: Backend snapshot, database, configuration, model, fake, and
  evaluator work can start after Setup in parallel with US1/US2. Assistance
  client integration depends on the US1 draft shell and US2 timezone
  provenance.
- **Full-stack verification (Phase 6)**: Depends on every selected user story.
- **Documentation/release (Phase 7)**: Depends on verified behavior; T076 is
  strictly last.

### User Story Dependencies

- **US1 (P1)**: Requires T003–T007. It does not require AI configuration and is
  the suggested MVP.
- **US2 (P2)**: Requires T003–T007 and integrates after T016–T018, while its
  selector can be developed independently.
- **US3 (P3)**:
  - T029–T039 form the source-snapshot and durable-accounting chain.
  - T040–T047 form the configuration/model/fake chain and can run alongside
    snapshot work after T028.
  - T048–T055 depend on those chains plus the US1/US2 client form.
  - T056 can run after the output contract is fixed; T057–T058 depend on T044
    and T056.

### Within Each User Story

- Write and run the listed failing unit, component, and integration contract tests
  before implementation; run explicitly labeled browser/system convergence only
  after its lower-layer behavior exists.
- Generate the schema migration only after the failing schema/repository tests
  define the intended behavior.
- Complete repository and service contracts before actions and UI integration.
- Complete deterministic lower-layer tests before browser/system convergence.
- Treat client pending state as UX only; PostgreSQL remains the correctness
  boundary for quotas and confirmation idempotency.

## Parallel Opportunities

- **Foundation**: T003 and T004 use separate files; T005 follows T004, T006
  follows T005, and T007 follows T003/T005.
- **US1**: T008–T011 can be authored in parallel. T015 can proceed alongside
  T012–T014 after its catalog assertions exist.
- **US2**: T020 and T021 can run in parallel; T023 and T024 can run in parallel
  before T025.
- **US3 source chain**: T029–T033 can run in parallel. T034 and T036 can then
  run in parallel; Worker persistence converges after DTO, adapter, and schema.
- **US3 model chain**: T040–T042 can run in parallel, followed by parallel T043,
  T044, and T045; router/runtime wiring then proceeds in order.
- **US3 client/evaluation**: T048–T050 can run in parallel. T056 can be authored
  while action/client implementation proceeds.
- **Documentation**: T067–T075 can run in parallel after T066; README remains
  ordered last.

## Parallel Examples

### User Story 1

```text
Task T008: PostgreSQL concurrent/idempotent confirmation tests
Task T009: Web confirmation-flow contract tests
Task T010: Manual form component/accessibility tests
Task T011: Manual-form catalog assertions
```

### User Story 2

```text
Task T020: Timezone Combobox component tests
Task T021: Browser detection and precedence form tests
Task T023: Controlled selector implementation
Task T024: Localized timezone copy
```

### User Story 3

```text
Task T029: Shared Mastodon snapshot tests
Task T032: PostgreSQL snapshot/accounting tests
Task T040: Optional runtime configuration tests
Task T041: Model adapter/privacy tests
Task T042: Compatible fake tests
Task T056: Ten synthetic evaluation fixtures
```

## Implementation Strategy

### MVP First

1. Complete T001–T007.
2. Complete T008–T019 for US1.
3. Stop and run the US1 independent test.
4. Deploy/demo the complete manual public/unlisted creation path if desired;
   model configuration is not required.

### Incremental Delivery

1. **MVP**: Setup + Foundation + US1 delivers safe manual creation.
2. **Timezone increment**: US2 removes arbitrary timezone text and adds
   browser-aware offset-first selection.
3. **Assistance increment**: US3 adds optional bounded AI prefilling and the
   ten-case evaluator without weakening manual confirmation.
4. **Release convergence**: Complete isolated verification, authoritative docs,
   operations guidance, and only then the README roadmap update.

## Notes

- `[P]` never applies to concurrent edits of `package-lock.json`,
  `packages/i18n/messages/zh-CN/web.json`, `confirmation-form.tsx`,
  `create-flow.ts`, `public-giveaway-repositories.ts`, or Compose configuration.
- Generated Drizzle migration and metadata are one cohesive task.
- The model evaluator uses only synthetic fixtures, contacts a real compatible
  provider only when explicitly invoked by a hoster, and writes no tracked
  report or raw content.
- Private/direct posts, remote organizers, boost rules, editing, cancellation,
  candidate freezing, drawing, and result publication changes remain out of
  scope.
