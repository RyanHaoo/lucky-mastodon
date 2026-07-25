# Tasks: Engagement Rule Combinations

**Input**: Design documents from
`specs/005-engagement-rule-combinations/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`,
`contracts/`, and `quickstart.md`

**Tests**: Every group starts with automated tests that must fail for the
intended behavior before implementation. A group may be committed only after
its focused green gate, `git diff --check`, and scoped-diff review pass.

**Organization**: Six implementation groups preserve the requested test and
commit boundaries. Group 1 contains Spec Kit setup plus the shared foundation;
Groups 2-5 map to user stories; Group 6 owns cross-cutting system proof and
authority updates.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel because it changes different files and has no
  dependency on another incomplete task in the group
- **[Story]**: Maps a task to `US1`, `US2`, `US3`, or `US4`
- Every task names the exact repository file or directory it changes or
  verifies

---

## Group 1: Shared Foundation

### Phase 1: Setup

**Purpose**: Establish a clean baseline and protect existing user changes
before schema/domain work begins.

- [X] T001 Record the pre-feature baseline by running `npm test`, `npm run test:integration`, `npm run precommit`, and `npm run db:migrations:check` against `packages/domain/`, `packages/db/`, `packages/mastodon/`, `apps/web/`, and `apps/worker/`; stop and document any pre-existing failure before editing these paths

### Phase 2: Foundational Models, Persistence, and Migration

**Purpose**: Establish the canonical rule contract, uniform limit, immutable
Bot binding, and legacy policy boundary required by every user story.

**Critical path**: No user-story implementation begins until this phase passes
its commit gate.

#### Red tests

- [X] T002 [P] Add failing table-driven tests for all seven canonical rule sets, empty/unknown/duplicate/malformed rejection, canonical ordering, inclusive OR, source-independent candidacy, and the 4,095 final limit in `packages/domain/src/public-giveaway-core.unit.test.ts`
- [X] T003 [P] Add failing schema-v2 draft tests for known rule arrays, empty draft selection, cardinality/size bounds, unknown/duplicate rejection, and version-1 favorite restoration in `packages/db/src/public-giveaway-security.unit.test.ts` and `packages/db/test/confirmation-draft.integration.test.ts`
- [X] T004 [P] Add failing PostgreSQL migration and repository tests for canonical rule arrays, `legacy_favorite_v1`, `engagement_or_v1`, creation-link/event bound-Bot foreign keys, active/collecting/delayed/frozen/completed/failed backfill, immutable event policy, and unchanged frozen candidate/result rows in `packages/db/test/public-giveaway-core.integration.test.ts` and `packages/db/test/public-giveaway-result.integration.test.ts`

#### Implementation

- [X] T005 Implement and export `EligibilityRule`, canonical non-empty `EligibilityRuleSet`, strict validation, inclusive-OR helpers, and the 4,095 candidate invariant in `packages/domain/src/public-giveaway-core.ts` and `packages/domain/src/index.ts`
- [X] T006 Add event rule arrays, candidate policy version, creation-link/event bound-Bot references, draft schema-v2 arrays, and canonical/check constraints in `packages/db/src/schema.ts`; generate `packages/db/drizzle/0006_engagement_rule_combinations.sql`, `packages/db/drizzle/meta/0006_snapshot.json`, and update `packages/db/drizzle/meta/_journal.json`
- [X] T007 Implement schema-v2 confirmation draft validation, version-1 favorite restoration, empty-draft preservation, and strict known-value allowlisting in `packages/db/src/public-giveaway-security.ts`
- [X] T008 Implement atomic creation-link/event Bot binding, canonical rule persistence, policy-version mapping, immutable event creation, and migration-compatible repository projections in `packages/db/src/public-giveaway-repositories.ts`
- [X] T009 Export the new domain/database contracts without adding app imports or generic shared utilities in `packages/db/src/index.ts` and `packages/domain/src/index.ts`

#### Group 1 test and commit gate

- [X] T010 Run the Group 1 green gate against `packages/domain/src/public-giveaway-core.unit.test.ts`, `packages/db/src/public-giveaway-security.unit.test.ts`, `packages/db/test/confirmation-draft.integration.test.ts`, `packages/db/test/public-giveaway-core.integration.test.ts`, `packages/db/test/public-giveaway-result.integration.test.ts`, and `packages/db/drizzle/`: focused unit/integration tests, Domain and DB typechecks, `npm run db:migrations:check`, `npm run precommit`, and `git diff --check`
- [X] T011 Commit only validated Group 1 changes under `packages/domain/`, `packages/db/`, `packages/db/drizzle/`, and the planning artifacts plus completed Group 1 checkboxes in `specs/005-engagement-rule-combinations/` with proposed message `feat(domain): model engagement eligibility rules`; do not commit if T010 fails or if staged files extend beyond the reviewed Group 1 scope

**Testing gate**: T002-T004 fail before T005-T009; T010 passes against real
PostgreSQL semantics; historical frozen/result material is byte-for-byte
unchanged and unfinished rows use the new 4,095 limit.

**Commit gate**: T011 is permitted only after the green gate and staged-scope
review pass.

**Foundation checkpoint**: The canonical rule and persistence contracts are
available to every app without yet exposing incomplete UI or collection
behavior.

---

## Group 2: User Story 1 — Select Participation Rules (Priority: P1)

### Phase 3: Accessible Selection and Exact Confirmation

**Goal**: Organizers can select any non-empty OR combination, receive precise
localized validation, recover their known selections, and create one event
with exactly that immutable rule set.

**Independent test**: Open a valid creation form, verify three unchecked
keyboard-operable checkboxes, submit every valid subset, then submit empty,
unknown, duplicated, unavailable, and temporarily uncheckable selections.
Valid sets persist exactly; invalid sets create no event; model assistance
never changes the selection.

#### Red tests

- [X] T012 [P] [US1] Add failing Server Action tests for `FormData.getAll("eligibilityRules")`, all seven subsets, canonical persistence, empty/unknown/duplicate/malformed rejection, definitive unavailable/missing-permission handling, temporary recovery, known-value preservation, and model-assistance omission in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`, `apps/web/app/[locale]/create/[token]/actions.unit.test.ts`, and `apps/web/app/[locale]/create/[token]/unsupported-options.unit.test.ts`
- [X] T013 [P] [US1] Add failing component tests for three initially unchecked native checkboxes, fieldset/legend/description association, Tab/Space operation, OR explanation, multi-selection, field-error focus, recoverable value restoration, and AI response isolation in `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`
- [X] T014 [P] [US1] Add failing Bot identity tests for normalized configured-account verification, global Account upsert, event-connection representation binding, migrated-link reconciliation, collision failure, and content-safe temporary confirmation state in `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`, and `packages/db/test/public-giveaway-core.integration.test.ts`
- [X] T015 [P] [US1] Add failing scope-contract tests proving new/renewed grants require `read:accounts`, `read:blocks`, and `read:statuses`, resolution alone adds `read:search`, old tokens may contain `read:favourites`, and new grants do not request it in `packages/mastodon/src/remote-instance-client.unit.test.ts` and `packages/mastodon/src/index.unit.test.ts`

#### Implementation

- [X] T016 [US1] Remove `read:favourites` from new/renewed least-privilege scope construction while retaining old-token subset compatibility and resolution-only `read:search` in `packages/mastodon/src/remote-instance-client.ts` and `packages/mastodon/src/index.ts`
- [X] T017 [US1] Return the normalized configured Bot account, upsert its global identity, bind its organizer-connection representation, and reconcile unused migrated creation links during Worker startup/mention preparation in `apps/worker/src/mastodon/masto-worker-adapter.ts`, `apps/worker/src/tasks/public-giveaway-creation.ts`, `apps/worker/src/index.ts`, and `packages/db/src/public-giveaway-repositories.ts`
- [X] T018 [US1] Replace scalar confirmation handling with raw repeated-field validation, canonical rule arrays, draft-v2 recovery, stable eligibility errors, definitive capability rejection, temporary retry behavior, and exact event persistence in `apps/web/app/[locale]/create/[token]/create-flow.ts` and `apps/web/app/[locale]/create/[token]/actions.ts`
- [X] T019 [US1] Replace the favorite-only radio with three native checkboxes, accessible OR guidance, preserved selection state, and associated localized errors in `apps/web/components/public-giveaway/confirmation-form.tsx`
- [X] T020 [US1] Add localized Web labels, descriptions, OR guidance, missing/invalid/unavailable rule messages, and temporary reconciliation feedback in `packages/i18n/messages/zh-CN/web.json`; update catalog shape typing/assertions in `packages/i18n/src/index.ts` and `packages/i18n/src/catalogs.unit.test.ts`

#### Group 2 test and commit gate

- [X] T021 [US1] Run the Group 2 green gate against `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`, `apps/web/app/[locale]/create/[token]/actions.unit.test.ts`, `apps/web/app/[locale]/create/[token]/unsupported-options.unit.test.ts`, `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`, `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`, `packages/mastodon/src/remote-instance-client.unit.test.ts`, and `packages/i18n/src/catalogs.unit.test.ts`: focused tests, Web/Worker/Mastodon/i18n typechecks, `npm run precommit`, and `git diff --check`
- [X] T022 [US1] Commit only validated Group 2 changes under `apps/web/`, `apps/worker/src/mastodon/`, `apps/worker/src/tasks/public-giveaway-creation.ts`, `apps/worker/src/index.ts`, `packages/mastodon/`, `packages/i18n/`, the reviewed Bot-binding repository changes in `packages/db/src/public-giveaway-repositories.ts`, and completed Group 2 checkboxes in `specs/005-engagement-rule-combinations/tasks.md` with proposed message `feat(web): support engagement rule selection`; do not commit unless T021 passes

**Testing gate**: T012-T015 fail before T016-T020; T021 passes; every valid
subset creates exactly one event, invalid selections create none, and no model
request/response owns the rule field.

**Commit gate**: T022 is permitted only after the green gate and staged-scope
review pass.

**US1 checkpoint**: Rule selection, confirmation, and recovery are
independently usable and testable. Collection remains behind Group 3.

---

## Group 3: User Story 2 — Form One Candidate Set From Multiple Interactions (Priority: P1)

### Phase 4: Bounded Mastodon Sources and Deduplicated Freeze

**Goal**: Freeze one complete candidate union from every selected interaction,
with direct-reply privacy, identity deduplication, fixed exclusions, safe
source recovery boundaries, and the uniform 4,095 limit.

**Independent test**: For each rule set, collect accounts from selected and
unselected sources, including overlaps, repeated replies, descendants,
private/direct replies, organizer/Bot/blocked accounts, pending refresh,
saturated context, transient interruption, and exactly 4,095/4,096 eligible
accounts. Only the complete deduplicated allowed union freezes.

#### Red tests

- [X] T023 [P] [US2] Add failing adapter tests for boost `limit=80` pagination, same-origin opaque Link cursors, bounded 30-second/64-MiB context reads, direct-parent matching, public/unlisted acceptance, descendant/private/direct rejection, repeated authors, async-refresh metadata, 4,096-descendant saturation, and content-free failures in `packages/mastodon/src/remote-instance-client.unit.test.ts`
- [X] T024 [P] [US2] Add failing Worker tests for canonical phase routing, skipped sources, cross-source/repeated-reply deduplication, organizer/Bot/blocked exclusions, pending-refresh deferral without persistence, saturated-context failure, source-specific permanent failure, exactly-4,095 success, 4,096 failure, and no partial draw in `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`
- [X] T025 [P] [US2] Add failing PostgreSQL tests for fixed exclusions before observations, phase/cursor compare-and-swap, source-neutral observation upserts, identity convergence/conflict, exclusion-filtered eligible counts, one snapshot, and immutable finalization in `packages/db/test/public-giveaway-result.integration.test.ts` and `packages/db/test/public-giveaway-freeze-recovery.integration.test.ts`
- [X] T026 [P] [US2] Add failing domain tests proving rule-source union semantics do not alter canonical candidate order, snapshot material, digest, draw inputs, or one-candidacy behavior in `packages/domain/src/public-giveaway-core.unit.test.ts` and `packages/domain/src/public-giveaway-result.unit.test.ts`

#### Implementation

- [X] T027 [US2] Implement boost account pagination and a reply-context projection that returns only normalized authors, async-refresh timing, and saturation state under explicit timeout/decoded-size guards in `packages/mastodon/src/remote-instance-client.ts`, `packages/mastodon/src/public-giveaway-core.ts`, and `packages/mastodon/src/index.ts`
- [X] T028 [US2] Generalize snapshot persistence to seed policy-specific exclusions, accept `blocks`, `favorites`, `boosts`, `replies`, and `ready` cursors, persist source-neutral observations atomically, and return exclusion-filtered eligible counts in `packages/db/src/public-giveaway-repositories.ts`
- [X] T029 [US2] Generalize freeze orchestration to traverse selected phases in canonical order, honor validated Link cursors, defer settled reply refresh through `organizer_freeze`, fail saturated/permanent sources, apply the 4,095 final limit, and finalize only at `ready` in `apps/worker/src/tasks/public-giveaway-result.ts`
- [X] T030 [US2] Wire favorite, boost, and reply readers through the event's authoritative connection without origin-mode branching in `apps/worker/src/index.ts`
- [X] T031 [US2] Add stable content-free response-size, reply-saturation, capability, and source-failure mappings without logging reply content, blocks, complete URLs, or provider bodies in `packages/mastodon/src/instance-failure.ts` and `apps/worker/src/tasks/public-giveaway-result.ts`

#### Group 3 test and commit gate

- [X] T032 [US2] Run the Group 3 green gate against `packages/mastodon/src/remote-instance-client.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`, `packages/db/test/public-giveaway-result.integration.test.ts`, `packages/db/test/public-giveaway-freeze-recovery.integration.test.ts`, `packages/domain/src/public-giveaway-core.unit.test.ts`, and `packages/domain/src/public-giveaway-result.unit.test.ts`: focused unit/integration tests, Domain/Mastodon/DB/Worker typechecks, `npm run db:migrations:check`, `npm run precommit`, and `git diff --check`
- [X] T033 [US2] Commit only validated Group 3 changes under `packages/mastodon/`, `packages/db/src/public-giveaway-repositories.ts`, `packages/domain/`, `apps/worker/src/tasks/public-giveaway-result.ts`, `apps/worker/src/index.ts`, and completed Group 3 checkboxes in `specs/005-engagement-rule-combinations/tasks.md` with proposed message `feat(worker): collect engagement candidate unions`; do not commit unless T032 passes

**Testing gate**: T023-T026 fail before T027-T031; T032 passes; no source
evidence or reply content is persisted, and no incomplete selected-source union
can freeze or draw.

**Commit gate**: T033 is permitted only after the green gate and staged-scope
review pass.

**US2 checkpoint**: Every atomic source and all seven combinations produce one
complete, private-until-frozen candidate union.

---

## Group 4: User Story 3 — Understand the Published Rule and Result (Priority: P2)

### Phase 5: Localized Rule Publication and Public Verification

**Goal**: Event announcements and public details show all and only selected
rules with clear OR meaning while preserving active-event privacy and existing
frozen-result verification.

**Independent test**: Render active, delayed, failed, frozen, drawn, and
published events for every rule set. The immutable rule summary remains
visible and consistent; active candidates/counts, reply bodies, source
evidence, exclusions, and internal errors remain absent.

#### Red tests

- [ ] T034 [P] [US3] Add failing public read-model tests for persisted canonical rule arrays across active/freeze-delayed/failed/frozen/drawn/result-published states, active candidate redaction, historical frozen snapshots above the new limit, and absence of source/evidence fields in `packages/db/src/public-giveaway-read-model.unit.test.ts`
- [ ] T035 [P] [US3] Add failing component/page tests for an always-visible eligibility summary, atomic rule labels, inclusive-OR wording, collapsed timeline independence, frozen reproducibility material, and no reply content/evidence in `apps/web/components/public-giveaway/public-details.component.test.tsx` and `apps/web/app/[locale]/giveaways/[publicId]/public-details.unit.test.ts`
- [ ] T036 [P] [US3] Add failing Worker/catalog tests for localized atomic rule labels, any-of formatting, exact selected-set event announcements, and unchanged result publication identity in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts` and `packages/i18n/src/catalogs.unit.test.ts`

#### Implementation

- [ ] T037 [US3] Replace hardcoded favorite-only public projections with validated persisted `eligibilityRules` while retaining candidate redaction and historical snapshot readability in `packages/db/src/public-giveaway-read-model.ts`
- [ ] T038 [US3] Add shared-shape `zh-CN` Web and Worker atomic rule labels plus inclusive-OR templates without seven combination strings in `packages/i18n/messages/zh-CN/web.json`, `packages/i18n/messages/zh-CN/worker.json`, and `packages/i18n/src/index.ts`
- [ ] T039 [US3] Render an always-visible localized rule summary for every lifecycle state without live candidate counts, source evidence, or reply bodies in `apps/web/components/public-giveaway/public-details.tsx` and `apps/web/app/[locale]/giveaways/[publicId]/public-details.ts`
- [ ] T040 [US3] Include the persisted localized rule summary in the public/unlisted event announcement without changing reply binding, visibility, snapshot, draw, or result publication behavior in `apps/worker/src/tasks/public-giveaway-creation.ts`

#### Group 4 test and commit gate

- [ ] T041 [US3] Run the Group 4 green gate against `packages/db/src/public-giveaway-read-model.unit.test.ts`, `apps/web/components/public-giveaway/public-details.component.test.tsx`, `apps/web/app/[locale]/giveaways/[publicId]/public-details.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`, and `packages/i18n/src/catalogs.unit.test.ts`: focused tests, DB/Web/Worker/i18n typechecks, `npm run precommit`, and `git diff --check`
- [ ] T042 [US3] Commit only validated Group 4 changes under `packages/db/src/public-giveaway-read-model.ts`, `packages/i18n/`, `apps/web/components/public-giveaway/`, `apps/web/app/[locale]/giveaways/`, `apps/worker/src/tasks/public-giveaway-creation.ts`, and completed Group 4 checkboxes in `specs/005-engagement-rule-combinations/tasks.md` with proposed message `feat(ui): publish engagement eligibility rules`; do not commit unless T041 passes

**Testing gate**: T034-T036 fail before T037-T040; T041 passes; active
privacy is unchanged and frozen candidates remain interpretable under the
exact immutable rule set.

**Commit gate**: T042 is permitted only after the green gate and staged-scope
review pass.

**US3 checkpoint**: Participants and verifiers can understand qualification
without learning live or interaction-specific evidence.

---

## Group 5: User Story 4 — Preserve Existing Events and Recovery Guarantees (Priority: P3)

### Phase 6: Legacy Compatibility and Restart-Safe Recovery

**Goal**: Pre-feature favorite-only events retain historical meaning while new
multi-source events resume exact progress and produce at most one immutable
snapshot, draw, and result.

**Independent test**: Load legacy events in every lifecycle state, resume old
cursor/job values, interrupt each new source after durable progress, recover
within the existing window, and retry result publication. Historical
exclusions/results remain unchanged; unfinished events use 4,095; no retry
duplicates work or redraws.

#### Red tests

- [ ] T043 [P] [US4] Add failing compatibility tests for migrated active/collecting/freeze-delayed/frozen/completed/failed events, historical exclusions, old `blocks:`, `favorites:<cursor>`, and `ready` cursors, unchanged snapshot/digest/winner material, and the new unfinished-event limit in `packages/db/test/public-giveaway-core.integration.test.ts`, `packages/db/test/public-giveaway-result.integration.test.ts`, and `packages/db/test/public-giveaway-freeze-recovery.integration.test.ts`
- [ ] T044 [P] [US4] Add failing Worker tests for source-by-source interruption/resume, exact phase retention, async-refresh retry lower bounds, recovery-window expiry, permanent selected-source failure, no partial publication, and one result after publication retry in `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`
- [ ] T045 [P] [US4] Add failing queue/parser/dispatcher tests proving existing `freeze_favorite_candidates` payloads and singleton keys continue routing to the generalized handler without a new job type or duplicate job in `packages/db/src/job-queue.unit.test.ts` and `apps/worker/src/tasks/job-dispatcher.unit.test.ts`

#### Implementation

- [ ] T046 [US4] Preserve historical policy exclusions and decode/advance legacy plus new cursor phases without recollecting completed pages in `packages/db/src/public-giveaway-repositories.ts` and `apps/worker/src/tasks/public-giveaway-result.ts`
- [ ] T047 [US4] Retain `freeze_favorite_candidates` as the durable payload discriminator and register the generalized freeze handler under that key in `packages/db/src/job-queue.ts`, `apps/worker/src/tasks/job-dispatcher.ts`, and `apps/worker/src/index.ts`
- [ ] T048 [US4] Reuse the existing connection-scoped `organizer_freeze` episode for favorite/boost/reply transient reads and async refresh, preserving recovery expiry, one snapshot, failure publication, cleanup, and no-redraw transitions in `packages/db/src/public-giveaway-repositories.ts` and `apps/worker/src/tasks/public-giveaway-result.ts`
- [ ] T049 [US4] Harden public/result recovery mappings so already frozen/completed rows bypass recollection and publication retries reuse stored candidate/result identity in `packages/db/src/public-giveaway-read-model.ts`, `packages/db/src/public-giveaway-repositories.ts`, and `apps/worker/src/tasks/public-giveaway-result.ts`

#### Group 5 test and commit gate

- [ ] T050 [US4] Run the Group 5 green gate against `packages/db/test/public-giveaway-core.integration.test.ts`, `packages/db/test/public-giveaway-result.integration.test.ts`, `packages/db/test/public-giveaway-freeze-recovery.integration.test.ts`, `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`, `packages/db/src/job-queue.unit.test.ts`, and `apps/worker/src/tasks/job-dispatcher.unit.test.ts`: focused unit/integration tests, DB/Worker typechecks, `npm run db:migrations:check`, `npm run precommit`, an `rg` check that no replacement freeze task discriminator exists, and `git diff --check`
- [ ] T051 [US4] Commit only validated Group 5 changes under `packages/db/`, `apps/worker/src/tasks/public-giveaway-result.ts`, `apps/worker/src/tasks/job-dispatcher.ts`, `apps/worker/src/index.ts`, and completed Group 5 checkboxes in `specs/005-engagement-rule-combinations/tasks.md` with proposed message `fix(worker): preserve engagement freeze compatibility`; do not commit unless T050 passes

**Testing gate**: T043-T045 fail before T046-T049; T050 passes; legacy
favorite semantics and immutable historical outcomes survive the upgrade while
new source recovery resumes one coherent union.

**Commit gate**: T051 is permitted only after the green gate and staged-scope
review pass.

**US4 checkpoint**: Every lifecycle state and durable recovery path is
upgrade-safe and idempotent.

---

## Group 6: Cross-Cutting Verification and Authorities

### Phase 7: Typed Fakes, Production-Container Proof, and Documentation

**Purpose**: Prove the complete feature across both organizer-origin
relationships, enforce privacy/content safety, and update repository
authorities only after behavior is complete.

#### Red tests

- [ ] T052 [P] Add failing typed-fake tests for favorite/boost pages, reply parent/visibility fixtures, overlapping identities, Bot/organizer/blocked observations, async-refresh timing, saturation, and source-specific recoverable/permanent faults in `tests/fakes/external/src/contracts.unit.test.ts`, `tests/fakes/external/src/mastodon/public-giveaway-result.unit.test.ts`, and `tests/fakes/external/src/mastodon/instance-outage-recovery.unit.test.ts`
- [ ] T053 [P] Add failing typed-client tests for engagement scenario configuration, source fault phases, refresh clearing, and content-safe sanitized state through `createLocalTestClient` in `tests/compose/local-test-client.unit.test.ts`
- [ ] T054 [P] Add failing production-container journeys for configured-origin favorite, other-origin boost, reply across both origin relationships, all-three cross-source union, definitive confirmation rejection, transient source recovery, Bot/organizer exclusion, 4,095/4,096 boundaries, localized OR summaries, no reply content, one result, revocation, and cleanup in `tests/e2e/public-giveaway-core.spec.ts`

#### Implementation and integration

- [ ] T055 Implement typed engagement scenarios, `boost_page`/`reply_context` fault phases, content-free fake state, and deterministic source fixtures in `tests/fakes/external/src/contracts.ts` and `tests/fakes/external/src/mastodon/scenario-store.ts`
- [ ] T056 Implement fake `reblogged_by` pagination, reply context, `Mastodon-Async-Refresh`, 4,096 saturation, response-size/failure behavior, and safe state counters in `tests/fakes/external/src/mastodon/router.ts`
- [ ] T057 Extend only `createLocalTestClient` and the shared Compose context with the new typed controls in `tests/compose/local-test-client.ts`, `tests/compose/context.ts`, and `tests/compose/run.ts`; add no direct test-control `fetch` in browser or harness code
- [ ] T058 Complete and stabilize the representative system matrix in `tests/e2e/public-giveaway-core.spec.ts`, using semantic locators and production web/Worker images without multiplying all seven rule sets by both origins
- [ ] T059 Update authoritative product behavior, the 4,095 limit, rule semantics, privacy boundary, legacy policy, and architecture contracts in `doc/init/spec.md` and `doc/init/tech.md`
- [ ] T060 Update automated test ownership, fake controls, system matrices, manual compatibility checklist, and migration/recovery procedures in `doc/testing.md` and `doc/operations/compose.md`
- [ ] T061 Update repository, Web, Worker, shared-package, and localization guidance for rule arrays, bound-Bot identity, source collection, public presentation, and reply-content prohibition in `AGENTS.md`, `apps/web/AGENTS.md`, `apps/worker/AGENTS.md`, `packages/AGENTS.md`, and `packages/i18n/AGENTS.md`
- [ ] T062 Update `README.md` roadmap/status only after Groups 1-5 and the complete automated system proof pass; keep implementation-incomplete wording if any gate remains red

#### Group 6 test and commit gate

- [ ] T063 Run the SC-007 comprehension check with ten representative organizers using the rendered rule-selection wording, record only the anonymized aggregate prediction result in `specs/005-engagement-rule-combinations/quickstart.md`, require at least nine correct OR-semantics predictions, and obtain separate user authorization/participants before performing this external-coordination task
- [ ] T064 Validate every implemented scenario in `specs/005-engagement-rule-combinations/quickstart.md`; correct stale instructions in that file, record the live Mastodon compatibility checklist as a separately authorized release activity, and do not perform a live call, staging deployment, or data reset as part of this task
- [ ] T065 Run the Group 6 green gate against the complete repository: `npm run test:all`, `docker compose --env-file tests/compose/validation.env config --quiet`, and `docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet`; then use `rg` across `apps/`, `packages/`, `tests/`, and `doc/` to reject executable 5,000 limits, hardcoded public `favorite_only`, new `read:favourites` grants, replacement freeze job keys, ad hoc fake-control fetches, reply-body/source-evidence persistence, raw provider leakage, and model-owned eligibility fields; finish with `git diff --check`
- [ ] T066 Commit only validated Group 6 changes under `tests/`, `doc/`, `AGENTS.md`, component `AGENTS.md` files, `README.md`, and completed Group 6 checkboxes plus validation updates in `specs/005-engagement-rule-combinations/` with proposed message `test(engagement): prove and document rule combinations`; do not commit unless T063 and T065 pass and the staged scope contains no local artifacts or secrets

**Testing gate**: T052-T054 fail before T055-T062; T065 passes static, unit,
integration, coverage, accessibility, build, migration, and isolated Compose
system checks. No automated test contacts real Mastodon, drand, an LLM,
developer databases, `.env` files, or persistent volumes.

**Commit gate**: T066 is permitted only after the full green gate, SC-007
acceptance, content-safe artifact review, and staged-scope review pass.

**Final checkpoint**: All four stories, both organizer-origin relationships,
all atomic sources, compatibility states, privacy boundaries, and maintained
authorities are complete.

---

## Dependencies and Execution Order

### Group dependency graph

```text
Group 1 Foundation
  -> Group 2 US1 Selection
       -> Group 3 US2 Collection
       -> Group 4 US3 Publication
            \           /
             -> Group 5 US4 Compatibility/Recovery
                    -> Group 6 System Proof/Authorities
```

- **Group 1 blocks every story** because rule, policy, Bot, draft, and migration
  contracts must exist first.
- **Group 2 blocks Group 3** because new events must persist an immutable rule
  set before Worker can route sources.
- **Group 4 may begin after Group 2 while Group 3 is underway** because public
  rule presentation depends on persisted rules, not completed collection.
- **Group 5 depends on Groups 3 and 4** so compatibility covers collection,
  recovery, display, and result publication together.
- **Group 6 depends on all prior groups** and is the only full-system and
  authority-update commit.

### Within each group

1. Add every listed red test and confirm it fails for the intended missing
   behavior, not for fixture/setup errors.
2. Implement models/schema before repositories, adapters before orchestration,
   and orchestration before UI/system integration.
3. Run the exact focused green gate.
4. Run `git diff --check`, review migration safety, inspect content-safe
   diagnostics, and stage only the group's files.
5. Create only the group's proposed commit; never include a partially complete
   next group.

### Parallel opportunities

- Group 1 red-test tracks T002-T004 can run in parallel.
- Group 2 red-test tracks T012-T015 can run in parallel.
- Group 3 adapter, Worker, PostgreSQL, and domain red-test tracks T023-T026 can
  run in parallel.
- Group 4 read-model, component, and Worker/catalog red-test tracks T034-T036
  can run in parallel.
- Group 5 database, Worker, and queue compatibility red-test tracks T043-T045
  can run in parallel.
- Group 6 fake, typed-client, and E2E test authoring T052-T054 can run in
  parallel because they use different files; coordinate any later edits to
  shared scenario contracts.

## Parallel Execution Examples

### User Story 1

```text
T012 Web action contract tests
T013 Confirmation component tests
T014 Bot identity/reconciliation tests
T015 OAuth scope tests
```

### User Story 2

```text
T023 Mastodon adapter tests
T024 Worker phase-machine tests
T025 PostgreSQL snapshot tests
T026 Domain draw-invariance tests
```

### User Story 3

```text
T034 Public read-model tests
T035 Public component/page tests
T036 Worker notification/catalog tests
```

### User Story 4

```text
T043 Lifecycle migration tests
T044 Recovery/resume Worker tests
T045 Queue-token compatibility tests
```

## Independent Story Criteria

- **US1**: Every valid rule subset persists exactly; every invalid or
  definitively unavailable selection creates no event; temporary failure
  preserves known selections; the form is accessible and AI-independent.
- **US2**: Every selected source contributes to one complete deduplicated
  Account union; unselected/private/descendant interactions and fixed
  exclusions do not; exactly 4,095 succeeds and incomplete/4,096 unions do not
  draw.
- **US3**: Active and terminal views plus the Bot announcement show the exact
  immutable OR rules while exposing no live candidates, reply content, source
  evidence, exclusions, or internal failure data.
- **US4**: Every legacy lifecycle state, old cursor/job, transient source
  interruption, and publication retry converges on the historical or one new
  immutable outcome without duplicate snapshots, candidates, draws, or posts.

## Implementation Strategy

### Development MVP

Complete Groups 1-2 to deliver and independently test User Story 1: exact,
accessible rule selection and persistence. This is a development checkpoint,
not a releaseable partial deployment, because events using new rules require
Group 3 collection.

### Releaseable feature

Groups 1-5 are the minimum releaseable product behavior. Group 6 is still a
mandatory merge/release gate because the constitution requires isolated
system proof and maintained authorities.

### Incremental sequence

1. **Group 1**: Canonical domain/schema/migration foundation.
2. **Group 2**: US1 selection and exact confirmation.
3. **Group 3**: US2 complete candidate union.
4. **Group 4**: US3 public/Bot rule presentation.
5. **Group 5**: US4 legacy and recovery compatibility.
6. **Group 6**: Typed fakes, system proof, documentation, and full gate.

## Notes

- Keep the durable queue discriminator `freeze_favorite_candidates` even when
  internal names become rule-neutral.
- Collect blocks and fixed policy exclusions before candidate sources; compare
  only the exclusion-filtered deduplicated union with 4,095.
- Treat a settled 4,096-descendant context as saturated and incomplete even if
  filtering would leave fewer candidates.
- Persist no reply body, status evidence, per-rule source, private exclusion,
  provider body, credential, or protected token for verification.
- Existing frozen snapshots and results remain immutable even when they exceed
  the new unfinished-event limit.
- Proposed commits are implementation checkpoints, not authorization to
  deploy, call live services, reset data, or include unrelated working-tree
  changes.
