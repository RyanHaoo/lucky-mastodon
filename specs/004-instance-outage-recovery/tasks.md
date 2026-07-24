# Tasks: Instance Availability Recovery

**Input**: Design documents from `specs/004-instance-outage-recovery/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`,
`contracts/`, and `quickstart.md`

**Tests**: Every behavior group starts with tests that must fail for the intended
reason before implementation. A group may be committed only after its listed
green gate passes.

**Organization**: Tasks are grouped by user story and then by clean commit
group. Setup and foundational groups block story work. Cross-cutting system
proof follows independently testable story increments.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel because it changes different files and has no
  dependency on another incomplete task in the group
- **[Story]**: Maps a task to `US1`, `US2`, `US3`, or `US4`
- Every task names the exact repository file or directory it changes or verifies

---

## Phase 1: Setup

### Commit Group A — Dependencies and Worker duration configuration

**Purpose**: Add the selected mature libraries in their owning workspaces and
establish strict parsing for the two hoster-configurable durations.

- [X] T001 Add `pg-boss` to `packages/db/package.json`, add Cockatiel to `packages/mastodon/package.json`, and update `package-lock.json` with exact resolved dependency metadata
- [X] T002 [P] Add failing default, valid override, whitespace, zero, sign, decimal, overflow, and content-safe error tests for both duration variables in `apps/worker/src/availability-config.unit.test.ts`
- [X] T003 Implement strict `CREATION_LINK_VALIDITY_SECONDS` and `FREEZE_RECOVERY_WINDOW_SECONDS` parsing with defaults `172800` and `86400` in `apps/worker/src/availability-config.ts`
- [X] T004 Wire the parsed availability configuration into the Worker composition root without yet changing product transitions in `apps/worker/src/index.ts`
- [X] T005 Run the Group A green gate against `apps/worker/src/availability-config.unit.test.ts`, `apps/worker/src/index.ts`, `packages/db/package.json`, and `packages/mastodon/package.json`: `npm test -- --run apps/worker/src/availability-config.unit.test.ts`, Worker typecheck, Mastodon package typecheck, DB package typecheck, and `npm run precommit`

**Testing gate**: T002 fails before T003-T004; T005 passes; invalid non-empty
values stop Worker startup and never silently use defaults.

**Commit after gate**: `build(recovery): add resilience dependencies and duration config`

---

## Phase 2: Foundational Infrastructure

**Critical path**: All four user stories depend on Commit Groups B-D.

### Commit Group B — Shared failure classification and request policies

**Purpose**: Separate bounded request retry, durable outage deferral, ambiguous
writes, and permanent failures before any workflow adopts recovery behavior.

- [X] T006 [P] Add a failing table-driven classification matrix for success, timeout, abort, DNS/connect/reset, malformed transport response, HTTP 408/425/429/5xx, invalid `Retry-After`, authentication, permission, validation, missing resource, safety, and compatibility outcomes in `packages/mastodon/src/instance-failure.unit.test.ts`
- [X] T007 [P] Add failing deterministic-clock tests for idempotent Worker reads, interactive Web operations, ambiguous Bot writes, request budgets, cancellation, exponential jitter, and `Retry-After` lower bounds in `packages/mastodon/src/request-policy.unit.test.ts`
- [X] T008 Implement the stable `success`, `recoverable_definite`, `recoverable_ambiguous`, and `permanent` classifier with content-free codes in `packages/mastodon/src/instance-failure.ts`
- [X] T009 Implement Cockatiel timeout/retry policy factories and policy-event diagnostics without product-level attempt limits in `packages/mastodon/src/request-policy.ts`
- [X] T010 Export the failure and request-policy contracts through `packages/mastodon/src/index.ts`
- [X] T011 Adopt the shared classification boundary for connection-scoped REST/OAuth calls while preserving existing identity and SSRF guards in `packages/mastodon/src/remote-instance-client.ts`
- [X] T012 Adopt the shared classification boundary for Bot REST calls and expose abortable request operations in `apps/worker/src/mastodon/masto-worker-adapter.ts`
- [X] T013 Run the Group B green gate against `packages/mastodon/src/instance-failure.unit.test.ts`, `packages/mastodon/src/request-policy.unit.test.ts`, `packages/mastodon/src/remote-instance-client.unit.test.ts`, and `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`: focused unit tests, Mastodon and Worker typechecks, then `npm run precommit`

**Testing gate**: T006-T007 fail before T008-T012; T013 passes; permanent
classes make zero retries, ambiguous writes never blindly repeat, and a valid
`Retry-After` is never violated.

**Commit after gate**: `feat(mastodon): classify failures and apply bounded request policies`

### Commit Group C — PostgreSQL-native queue adapter and migration ownership

**Purpose**: Introduce pg-boss behind a typed DB-owned boundary, including
transactional enqueue, scheduling, singleton keys, dead letters, and one-shot
schema management.

- [X] T014 [P] Add failing unit tests for the allowlisted job payload union, payload redaction, deterministic singleton keys, queue constants, retention, and producer/Worker runtime options in `packages/db/src/job-queue.unit.test.ts`
- [X] T015 [P] Add failing PostgreSQL tests for commit/rollback atomicity, singleton enforcement, `startAfter`, LISTEN/NOTIFY fallback behavior, expired-job recovery, and dead-letter routing in `packages/db/test/job-queue.integration.test.ts`
- [X] T016 [P] Add failing migration tests for pg-boss schema installation/upgrade, queue declaration, compatible restart, schema drift rejection, and content-safe diagnostics in `packages/db/test/job-queue-migration.integration.test.ts`
- [X] T017 Add the restart-safe legacy migration receipt columns and indexes for `durable_tasks` in `packages/db/drizzle/0001_pg_boss_cutover.sql` and mirror them in `packages/db/src/schema.ts`
- [X] T018 Implement the typed pg-boss producer, Drizzle transaction adapter, queue declarations, singleton options, retention constants, job validator, and count-only diagnostics in `packages/db/src/job-queue.ts`
- [X] T019 Extend the DB migration entry point to install/upgrade the `pgboss` schema and declare `lucky_mastodon_work` plus `lucky_mastodon_dead_letter` only during migration in `packages/db/src/migrate.ts`
- [X] T020 Export the queue producer, job contracts, transaction adapter, runtime verification, and diagnostics through `packages/db/src/index.ts`
- [X] T021 Run the Group C green gate against `packages/db/src/job-queue.unit.test.ts`, `packages/db/test/job-queue.integration.test.ts`, `packages/db/test/job-queue-migration.integration.test.ts`, `packages/db/drizzle/0001_pg_boss_cutover.sql`, and `packages/db/src/migrate.ts`: focused DB unit/integration tests, DB typecheck, `npm run db:migrations:check`, then `npm run precommit`

**Testing gate**: T014-T016 fail before T017-T020; T021 passes against
PostgreSQL; rollback leaves no job, duplicate logical work has one runnable job,
and runtime never performs queue schema migration.

**Commit after gate**: `feat(db): add postgres durable job queue adapter`

### Commit Group D — Runtime queue cutover and legacy bridge

**Purpose**: Move every producer and consumer off the handwritten executor,
bridge runnable legacy work once, and preserve safe shutdown/restart behavior.

- [X] T022 [P] Add failing payload-validation, handler-registration, expected-outcome completion, unexpected-failure retry/dead-letter, and graceful-stop tests in `apps/worker/src/tasks/job-dispatcher.unit.test.ts`
- [X] T023 [P] Add failing PostgreSQL tests proving each existing repository transition commits its domain write and pg-boss enqueue together in `packages/db/test/job-producer-cutover.integration.test.ts`
- [X] T024 [P] Add failing restart-safe bridge tests for pending, retry-pending, claimed, succeeded, failed, already-migrated, and unmigrated-runnable legacy rows in `packages/db/test/legacy-task-bridge.integration.test.ts`
- [X] T025 Implement the allowlisted handler registry and pg-boss Worker dispatcher, treating classified product outcomes as completed jobs and unexpected failures as queue failures, in `apps/worker/src/tasks/job-dispatcher.ts`
- [X] T026 Replace `durable_tasks` inserts in giveaway repositories with transaction-scoped pg-boss sends while retaining deterministic logical keys in `packages/db/src/public-giveaway-repositories.ts`
- [X] T027 Replace Web task production with a producer-only pg-boss runtime configured with migrations, supervision, and scheduling disabled in `apps/web/lib/public-giveaway-runtime.ts`
- [X] T028 Replace Worker claim/poll/lease execution with pg-boss startup, handlers, supervision, and ordered SIGTERM/SIGINT shutdown in `apps/worker/src/index.ts`
- [X] T029 Implement the restart-safe runnable legacy-task bridge and fail startup on any missing migration receipt in `packages/db/src/migrate.ts` and `apps/worker/src/index.ts`
- [X] T030 Delete the handwritten runtime executor and its obsolete lease tests after parity passes in `apps/worker/src/tasks/durable-task-executor.ts` and `apps/worker/src/tasks/durable-task-executor.unit.test.ts`
- [X] T031 Remove obsolete runtime durable-task claim, lease, retry, and write APIs while retaining read-only rollback-window mappings in `packages/db/src/public-giveaway-repositories.ts` and `packages/db/src/index.ts`
- [X] T032 Run the Group D green gate against `apps/worker/src/tasks/job-dispatcher.unit.test.ts`, `packages/db/test/job-producer-cutover.integration.test.ts`, `packages/db/test/legacy-task-bridge.integration.test.ts`, `apps/worker/src/index.ts`, and `apps/web/lib/public-giveaway-runtime.ts`: focused tests, Web/Worker/DB typechecks, `npm run db:migrations:check`, `npm run precommit`, and an `rg` check proving no runtime producer, claimer, lease loop, or executor references `durable_tasks`

**Testing gate**: T022-T024 fail before T025-T031; T032 passes; a crash cannot
lose committed domain work, expected outages do not consume queue retries, and
every runnable legacy row has exactly one migration receipt.

**Commit after gate**: `refactor(worker): cut over durable work to pg-boss`

**Foundation checkpoint**: Queue ownership, failure classification, bounded
request policies, migration, and runtime dispatch are independently verified.
User story work may now begin.

---

## Phase 3: User Story 1 — Receive Bot Responses After Host Recovery (Priority: P1) MVP

**Goal**: Every mention durably received by the Worker reaches one product
outcome, and every required Bot post is accepted exactly once after recoverable
Bot-host or Lucky-to-host failures.

**Independent test**: Receive one supported mention, interrupt streaming or each
Bot publication class with timeout/reset/rate-limit/maintenance, restart the
Worker where applicable, restore service, and observe one response without
another mention.

### Commit Group E — Durable Bot ingress and catch-up

- [ ] T033 [P] [US1] Add failing repository unit and PostgreSQL tests for checkpoint initialization, oldest-first cursor advance, durable account/target snapshot receipt, duplicate stream/catch-up delivery, atomic job enqueue, and terminal-outcome preservation in `packages/db/src/public-giveaway-repositories.unit.test.ts` and `packages/db/test/notification-ingestion.integration.test.ts`
- [ ] T034 [P] [US1] Add failing adapter tests for mention-only REST pagination with `limit=80` and opaque `min_id`, newest baseline lookup, disabled library reconnect, stream buffering, and abort handling in `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`
- [ ] T035 [P] [US1] Add failing supervisor tests for first-deployment baseline, existing-database baseline, connect-buffer-catch-up-live order, overlap deduplication, partial-page failure, disconnect recovery, rate limit, and Worker restart in `apps/worker/src/mastodon/notification-supervisor.unit.test.ts`
- [ ] T036 [P] [US1] Add failing mention-processing tests proving all supported, unsupported, ignored, deferred, and permanent outcomes load the stored receipt snapshot and never refetch the notification for correctness in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`
- [ ] T037 [US1] Add notification checkpoint, inbound processing state/source/job fields, and instance-operation recovery tables and constraints in `packages/db/drizzle/0002_notification_recovery.sql` and `packages/db/src/schema.ts`
- [ ] T038 [US1] Implement atomic receipt/upsert/checkpoint/enqueue, baseline initialization, recovery-episode, and processing-state repositories in `packages/db/src/public-giveaway-repositories.ts`
- [ ] T039 [US1] Implement mention pagination, newest-baseline reads, stream buffering hooks, and reconnect-disabled subscription support in `apps/worker/src/mastodon/masto-worker-adapter.ts`
- [ ] T040 [US1] Implement connect-buffer-catch-up-live supervision with durable per-family recovery backoff and first-start no-history behavior in `apps/worker/src/mastodon/notification-supervisor.ts`
- [ ] T041 [US1] Refactor mention processing to consume the persisted account/target snapshot and close each inbound notification with one stable product outcome in `apps/worker/src/tasks/public-giveaway-creation.ts` and `apps/worker/src/tasks/public-giveaway-feedback.ts`
- [ ] T042 [US1] Register the notification supervisor and `process_mention_notification` job lifecycle in `apps/worker/src/index.ts` and `apps/worker/src/tasks/job-dispatcher.ts`
- [ ] T043 [US1] Run the Group E green gate against `packages/db/test/notification-ingestion.integration.test.ts`, `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`, `apps/worker/src/mastodon/notification-supervisor.unit.test.ts`, and `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`: focused unit/integration tests, DB/Worker typechecks, migrations check, then `npm run precommit`

**Testing gate**: T033-T036 fail before T037-T042; T043 passes; cursor progress
never outruns committed receipt, overlap schedules one logical processing job,
and reconnect continues without a fixed attempt count.

**Commit after gate**: `feat(worker): recover bot notification ingress`

### Commit Group F — Idempotent Bot publication and creation-link delivery

- [ ] T044 [P] [US1] Add failing domain tests for publication state transitions, stable fingerprint input, accepted/reconciled success, recoverable deferral, ambiguity, and permanent rejection in `packages/domain/src/public-giveaway-feedback.unit.test.ts` and `packages/domain/src/public-giveaway-result.unit.test.ts`
- [ ] T045 [P] [US1] Add failing PostgreSQL tests for publication locking, attempt accounting, exact-once terminal transitions, atomic creation-link delivery timestamps, immutable 48-hour/default capture, custom capture, and reconciled `created_at` in `packages/db/test/bot-publication.integration.test.ts`
- [ ] T046 [P] [US1] Add failing adapter tests for idempotency-key POST, account-status pagination after first attempt, normalized reconciliation fields, disconnect-before-response, timeout, reset, rate limit, definitive absence, one match, and multiple matches in `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`
- [ ] T047 [P] [US1] Add failing publication-service tests across creation, unsupported, event, renewal, failure, and result posts, including ambiguity beyond Mastodon's one-hour idempotency window and no blind repost, in `apps/worker/src/tasks/bot-publication.unit.test.ts`
- [ ] T048 [US1] Add Bot publication states/timestamps/fingerprint/error fields and nullable creation-link delivery/validity/expiry fields with invariants in `packages/db/drizzle/0003_bot_publication_recovery.sql` and `packages/db/src/schema.ts`
- [ ] T049 [US1] Implement publication and creation-link delivery transitions, including immutable acceptance-time duration capture, in `packages/domain/src/public-giveaway-feedback.ts`, `packages/domain/src/public-giveaway-core.ts`, and `packages/db/src/public-giveaway-repositories.ts`
- [ ] T050 [US1] Implement Bot account-status listing and normalized reconciliation data in `apps/worker/src/mastodon/masto-worker-adapter.ts`
- [ ] T051 [US1] Implement one logical publication service with stable idempotency keys, fingerprint verification, pre-repost reconciliation, durable Bot-publication recovery, and content-safe uncertainty diagnostics in `apps/worker/src/tasks/bot-publication.ts`
- [ ] T052 [US1] Route creation, unsupported, event, renewal, failure, and result handlers through the publication service in `apps/worker/src/tasks/public-giveaway-creation.ts`, `apps/worker/src/tasks/public-giveaway-authorization.ts`, `apps/worker/src/tasks/public-giveaway-feedback.ts`, and `apps/worker/src/tasks/public-giveaway-result.ts`
- [ ] T053 [US1] Register `recover_instance_operation` and `reconcile_bot_publication` jobs with deterministic singleton keys in `apps/worker/src/tasks/job-dispatcher.ts`
- [ ] T054 [US1] Enforce `pending_delivery`, `valid`, `expired`, and `used` creation-link states from persisted acceptance time rather than preparation time in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [ ] T055 [US1] Run the Group F green gate against `packages/db/test/bot-publication.integration.test.ts`, `apps/worker/src/tasks/bot-publication.unit.test.ts`, `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`, and `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`: focused unit/integration tests, Domain/DB/Worker/Web typechecks, migrations check, then `npm run precommit`

**Testing gate**: T044-T047 fail before T048-T054; T055 passes; every required
post has one logical publication, an ambiguous write is reconciled before any
repeat POST, and link validity starts from the accepted status timestamp.

**Commit after gate**: `feat(worker): recover and reconcile bot publications`

**US1 checkpoint**: The MVP availability boundary is independently functional
from committed mention receipt through Bot-host acceptance.

---

## Phase 4: User Story 2 — Complete Interactive Creation Across Organizer Downtime (Priority: P1)

**Goal**: A delivered creation link remains useful while Lucky Mastodon is
reachable, temporary organizer-instance failures preserve exact form input, and
ambiguous submit never creates a duplicate event.

**Independent test**: With one delivered link, interrupt direct browser OAuth,
Lucky-to-instance authorization, target validation, and submit response; retry
with valid and expired grants and verify exact raw-value restoration plus one
event.

### Commit Group G — Durable confirmation and resumable authorization

- [ ] T056 [P] [US2] Add failing repository tests for draft allowlisting, string/size bounds, link-organizer binding, private reads, upsert, successful deletion, and expiry deletion in `packages/db/src/public-giveaway-security.unit.test.ts` and `packages/db/test/confirmation-draft.integration.test.ts`
- [ ] T057 [P] [US2] Add failing creation-flow tests for recoverable OAuth start/callback/target validation, valid-grant preservation, expired-grant reauthorization, exact raw-value restoration, invalid restored values with field errors, expired links, and committed-event response loss in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`
- [ ] T058 [P] [US2] Add failing Server Action and confirmation component tests for stable temporary codes, retry/reauthorize controls, retained labels/descriptions/values/errors, focus behavior, and no browser exposure of draft values in `apps/web/app/[locale]/create/[token]/actions.unit.test.ts` and `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`
- [ ] T059 [P] [US2] Add failing OAuth route tests proving no partial event/credential on recoverable failure and correct same-link resume after callback in `apps/web/app/api/auth/mastodon/start/route.unit.test.ts` and `apps/web/app/api/auth/mastodon/callback/route.unit.test.ts`
- [ ] T060 [US2] Add the private versioned confirmation-draft table, expiry constraints, and creation-link cascade in `packages/db/drizzle/0004_confirmation_drafts.sql` and `packages/db/src/schema.ts`
- [ ] T061 [US2] Implement bound draft persistence, exact allowlisted raw-value validation, successful cleanup, and expired-draft cleanup in `packages/db/src/public-giveaway-security.ts` and `packages/db/src/public-giveaway-repositories.ts`
- [ ] T062 [US2] Preserve a valid pending authorization on recoverable validation failure, persist drafts before returning retry guidance, restore after reauthorization, revalidate restored values, and return an existing committed event on retry in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [ ] T063 [US2] Map direct-browser and Lucky-to-instance failures to stable temporary/permanent action outcomes without exposing provider details in `apps/web/app/[locale]/create/[token]/actions.ts` and `apps/web/app/api/auth/mastodon/callback/route.ts`
- [ ] T064 [US2] Render localized retry, reauthorization, expired-link, and preserved-field behavior with semantic status/alert and focus handling in `apps/web/app/[locale]/create/[token]/feedback.tsx` and `apps/web/components/public-giveaway/confirmation-form.tsx`
- [ ] T065 [US2] Add matching `zh-CN` Web catalog keys and catalog-shape coverage for interactive temporary outcomes in `packages/i18n/messages/zh-CN/web.json`, `packages/i18n/src/web.ts`, and `packages/i18n/src/catalogs.unit.test.ts`
- [ ] T066 [US2] Run the Group G green gate against `packages/db/test/confirmation-draft.integration.test.ts`, `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`, `apps/web/app/api/auth/mastodon/callback/route.unit.test.ts`, and `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`: focused unit/component/integration tests, I18n/DB/Web typechecks, migrations check, then `npm run precommit`

**Testing gate**: T056-T059 fail before T060-T065; T066 passes; temporary
failures create no partial event, valid grants survive, expired grants restore
the exact bound draft after reauthorization, and ambiguous submit returns the
one committed event.

**Commit after gate**: `feat(web): preserve creation across instance outages`

**US2 checkpoint**: Interactive creation can be demonstrated independently with
one delivered link and a fake organizer instance.

---

## Phase 5: User Story 3 — Resolve Candidate Freezing After Organizer Recovery (Priority: P2)

**Goal**: Recoverable organizer failures defer the same private freeze snapshot
until a captured configurable boundary, then either resume once or fail once
without a winner; the public timeline explains the delay.

**Independent test**: Interrupt freeze before and during candidate paging,
recover before the default/custom boundary and at/after it, and verify one
snapshot/result or one terminal failure with correct localized timestamps.

### Commit Group H — Freeze recovery state machine and public timeline

- [ ] T067 [P] [US3] Add failing deterministic-clock domain tests for first-block boundary capture, immutable 24-hour/default and custom windows, before/at/after-boundary decisions, unique snapshot resume, partial-data privacy, and immutable frozen result in `packages/domain/src/public-giveaway-core.unit.test.ts` and `packages/domain/src/public-giveaway-result.unit.test.ts`
- [ ] T068 [P] [US3] Add failing PostgreSQL race and transition tests for `freeze_delayed`, recovery episode isolation, same snapshot/cursor resume, one expiry transaction, cleanup/publication enqueue, and no winner on failure in `packages/db/test/public-giveaway-freeze-recovery.integration.test.ts`
- [ ] T069 [P] [US3] Add failing Worker tests for timeout/reset/maintenance/rate-limit during first and later candidate pages, valid `Retry-After`, recovery before boundary, and no-op recovery at/after terminal resolution in `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`
- [ ] T070 [P] [US3] Add failing read-model and component tests for deadline, freeze start, blocked time, recovery expiry, completion time, event timezone formatting, delayed/failure states, accessibility, and partial-candidate redaction in `packages/db/src/public-giveaway-read-model.unit.test.ts` and `apps/web/components/public-giveaway/public-details.component.test.tsx`
- [ ] T071 [US3] Add `freeze_delayed`, freeze timing/boundary fields, immutable checks, and supporting recovery indexes in `packages/db/drizzle/0005_freeze_recovery.sql` and `packages/db/src/schema.ts`
- [ ] T072 [US3] Implement framework-neutral freeze boundary decisions and stable terminal codes in `packages/domain/src/public-giveaway-core.ts`
- [ ] T073 [US3] Implement atomic first-block capture, same-snapshot progress, resume, boundary expiry, authorization cleanup, and one failure-publication enqueue in `packages/db/src/public-giveaway-repositories.ts`
- [ ] T074 [US3] Refactor candidate paging to checkpoint only private complete progress, defer recoverable failures without a retry-count terminal, honor the persisted boundary over `Retry-After`, and resume the same snapshot in `apps/worker/src/tasks/public-giveaway-result.ts`
- [ ] T075 [US3] Schedule and dispatch freeze recovery by event/connection operation family in `apps/worker/src/tasks/job-dispatcher.ts`
- [ ] T076 [US3] Expose only safe freeze timing and existing-event publication state through `packages/db/src/public-giveaway-read-model.ts`
- [ ] T077 [US3] Render the localized delayed/failure timeline in event timezone without organizer origin or partial candidates in `apps/web/components/public-giveaway/public-details.tsx` and `apps/web/app/[locale]/giveaways/[publicId]/public-details.ts`
- [ ] T078 [US3] Add matching `zh-CN` timeline and freeze-failure catalog keys plus catalog-shape coverage in `packages/i18n/messages/zh-CN/web.json`, `packages/i18n/messages/zh-CN/worker.json`, `packages/i18n/src/web.ts`, `packages/i18n/src/worker.ts`, and `packages/i18n/src/catalogs.unit.test.ts`
- [ ] T079 [US3] Run the Group H green gate against `packages/domain/src/public-giveaway-core.unit.test.ts`, `packages/db/test/public-giveaway-freeze-recovery.integration.test.ts`, `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`, and `apps/web/components/public-giveaway/public-details.component.test.tsx`: focused unit/component/integration tests, all affected workspace typechecks, migrations check, then `npm run precommit`

**Testing gate**: T067-T070 fail before T071-T078; T079 passes; the boundary is
captured once, no partial snapshot becomes public, recovery completes the same
event once, and expiry creates one no-winner outcome.

**Commit after gate**: `feat(recovery): defer and resume candidate freezing`

**US3 checkpoint**: Freeze recovery is independently testable with a fake
organizer transport and deterministic clock.

---

## Phase 6: User Story 4 — Stop Clearly on Permanent Instance Failures (Priority: P3)

**Goal**: Definitive authorization, permission, validation, missing-resource,
safety, compatibility, and Bot-publication rejection outcomes stop immediately
without contaminating unrelated work.

**Independent test**: Exercise every permanent class during setup,
authorization, freeze, and Bot publication for same-origin and different-origin
connections; verify zero retries, one stable outcome, and unrelated progress.

### Commit Group I — Permanent outcomes and recovery isolation

- [ ] T080 [P] [US4] Add failing cross-workflow tests proving each permanent classifier result performs zero retry/deferral during organizer setup, authorization, and freeze in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-authorization.unit.test.ts`, and `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`
- [ ] T081 [P] [US4] Add failing tests for permanent first-response rejection, no fallback publication, operator-only stable outcome, existing-event publication failure visibility, and unchanged frozen result in `apps/worker/src/tasks/bot-publication.unit.test.ts` and `packages/db/src/public-giveaway-read-model.unit.test.ts`
- [ ] T082 [P] [US4] Add failing PostgreSQL isolation tests for `(instanceConnectionId, operationFamily)`, unrelated organizer/event progress, Bot stream versus Bot REST separation, and same-instance separate-family recovery in `packages/db/test/instance-operation-recovery.integration.test.ts`
- [ ] T083 [US4] Complete stable permanent-outcome handling and immediate terminal transitions across organizer setup, authorization, and freeze in `apps/worker/src/tasks/public-giveaway-creation.ts`, `apps/worker/src/tasks/public-giveaway-authorization.ts`, and `apps/worker/src/tasks/public-giveaway-result.ts`
- [ ] T084 [US4] Persist first-response operator outcomes and existing-event publication failures without creating fallback jobs or rewriting event/result state in `packages/db/src/public-giveaway-repositories.ts` and `packages/db/src/public-giveaway-read-model.ts`
- [ ] T085 [US4] Render the existing-event publication failure with localized accessible copy while retaining the event/result timeline in `apps/web/components/public-giveaway/public-details.tsx` and `packages/i18n/messages/zh-CN/web.json`
- [ ] T086 [US4] Enforce per-connection/per-operation-family scheduling and ensure a successful fresh request closes only its matching stale recovery episode in `packages/db/src/public-giveaway-repositories.ts` and `apps/worker/src/tasks/job-dispatcher.ts`
- [ ] T087 [US4] Run the Group I green gate against `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-authorization.unit.test.ts`, `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`, `apps/worker/src/tasks/bot-publication.unit.test.ts`, and `packages/db/test/instance-operation-recovery.integration.test.ts`: focused tests, all affected workspace typechecks, then `npm run precommit`

**Testing gate**: T080-T082 fail before T083-T086; T087 passes; permanent
outcomes never enter a recovery loop, first-response rejection never attempts a
fallback, and unrelated operation families continue.

**Commit after gate**: `feat(recovery): stop cleanly on permanent instance failures`

**US4 checkpoint**: All four user stories have independent automated proof below
the transport-level system suite.

---

## Phase 7: Cross-Cutting System Proof and Documentation

### Commit Group J — Deterministic outage fakes and harness controls

**Purpose**: Make every specified connection interruption reproducible without
real services, wall-clock waits, or raw transport calls outside the typed test
boundary.

- [ ] T088 [P] Add failing contract tests for phase-specific timeout, reset, disconnect, maintenance, rate-limit, ambiguous acceptance, definitive rejection, partial-page, and recovery controls in `tests/fakes/external/src/contracts.unit.test.ts`
- [ ] T089 [P] Add failing fake Mastodon tests for stream disconnect/reconnect, mention pagination, own-status reconciliation, idempotency-window expiry, organizer paging interruption, OAuth failures, and accepted-then-lost responses in `tests/fakes/external/src/mastodon/instance-outage-recovery.unit.test.ts`
- [ ] T090 [P] Add failing typed-client and harness tests for configuring faults independently by origin, connection phase, operation family, duration override, and recovery action in `tests/compose/local-test-client.unit.test.ts` and `tests/compose/harness.unit.test.ts`
- [ ] T091 Implement the typed outage scenario contracts and state transitions in `tests/fakes/external/src/contracts.ts` and `tests/fakes/external/src/mastodon/scenario-store.ts`
- [ ] T092 Implement fake REST, OAuth, and streaming interruption/recovery behavior in `tests/fakes/external/src/mastodon/router.ts` and `tests/fakes/external/src/mastodon/streaming.ts`
- [ ] T093 Extend only the shared `createLocalTestClient` boundary and Compose scenario context with the new typed controls in `tests/compose/local-test-client.ts`, `tests/compose/context.ts`, and `tests/compose/harness.ts`
- [ ] T094 Run the Group J green gate against `tests/fakes/external/src/contracts.unit.test.ts`, `tests/fakes/external/src/mastodon/instance-outage-recovery.unit.test.ts`, `tests/compose/local-test-client.unit.test.ts`, and `tests/compose/harness.unit.test.ts`: focused tests, fake-service and root typechecks, then `npm run precommit`

**Testing gate**: T088-T090 fail before T091-T093; T094 passes; every fault can
be scoped to one origin/family and cleared deterministically, and no new harness
code issues direct test-control `fetch` calls.

**Commit after gate**: `test(recovery): add deterministic instance outage controls`

### Commit Group K — Compose system verification, operations, and authorities

**Purpose**: Prove the complete user-visible contract, wire deployment defaults,
and update every repository authority in the same final group.

- [ ] T095 [P] Wire default duration values into `.env.example`, `compose.yaml`, and `tests/compose/validation.env`, and add failing default/custom/capture assertions in `tests/compose/context.ts` and `tests/compose/assertions.ts`
- [ ] T096 Add Bot-ingress system scenarios for stream disconnect, REST catch-up timeout/reset/rate-limit, overlap, Worker crash/restart, five-minute controlled recovery, and exactly one outcome in `tests/e2e/instance-outage-recovery.spec.ts`
- [ ] T097 Add Bot-publication system scenarios for every publication category, ambiguous accepted response, idempotency-window expiry, recoverable failure, permanent first-response rejection, and permanent existing-event rejection in `tests/e2e/instance-outage-recovery.spec.ts`
- [ ] T098 Add interactive system scenarios for direct-browser interruption, Lucky-to-instance interruption, authorization start/callback, target validation, confirmation submit, exact draft restoration, expired authorization, expired link, and committed-response loss in `tests/e2e/instance-outage-recovery.spec.ts`
- [ ] T099 Add freeze system scenarios for interruption before/during paging, partial-page resume, rate limit, default/custom boundary recovery before/at/after expiry, public timeline, and no-winner failure in `tests/e2e/instance-outage-recovery.spec.ts`
- [ ] T100 Add same-origin/different-origin coverage and unrelated-origin isolation to every applicable system matrix in `tests/e2e/instance-outage-recovery.spec.ts` and `tests/compose/assertions.ts`
- [ ] T101 Add startup, migration, schema drift, dead-letter, backlog, publication uncertainty, graceful shutdown, and restart assertions with content-safe artifact inspection in `tests/compose/run.ts` and `tests/compose/assertions.ts`
- [ ] T102 Update product and technical authorities for the implemented user-visible and runtime contracts in `doc/init/spec.md` and `doc/init/tech.md`
- [ ] T103 Update test boundaries, scenario matrices, and required commands in `doc/testing.md`
- [ ] T104 Update queue migration, rollback-window, duration configuration, diagnostics, shutdown/restart, and recovery procedures in `doc/operations/compose.md`
- [ ] T105 Update repository, Worker, Web, shared-package, and localization ownership guidance for the new queue/recovery/draft/timeline boundaries in `AGENTS.md`, `apps/worker/AGENTS.md`, `apps/web/AGENTS.md`, `packages/AGENTS.md`, and `packages/i18n/AGENTS.md`
- [ ] T106 Update `README.md` only after all user-visible behavior and required verification are complete
- [ ] T107 Validate the implemented workflow against every scenario in `specs/004-instance-outage-recovery/quickstart.md` and correct stale instructions in that file
- [ ] T108 Run the Group K green gate against the complete repository: `npm run test:all`, `docker compose --env-file tests/compose/validation.env config --quiet`, and `docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet`; then use `rg` across `apps/`, `packages/`, `tests/`, and `doc/` to reject raw provider leakage, fixed three-attempt product termination, handwritten task leases, runtime pg-boss migrations, and unapproved external-service calls

**Testing gate**: T095-T101 fail before their implementation/configuration is
complete; T108 passes all static, unit, integration, coverage, accessibility,
build, migration, and isolated Compose system checks. No staging deployment,
live Mastodon call, production release, or data reset is part of this gate.

**Commit after gate**: `test(recovery): prove and document instance outage handling`

---

## Dependencies and Execution Order

### Commit-group dependency graph

```text
A Dependencies/config
  -> B Failure policies
  -> C Queue adapter/migrations
  -> D Runtime queue cutover
       -> E Bot ingress
       -> F Bot publication
       -> G Interactive creation
       -> H Freeze recovery
       -> I Permanent outcomes
            -> J Outage fakes/harness
            -> K Full system/docs
```

- **A-D are sequential foundation work**: each commit must leave the repository
  green and D blocks all user stories.
- **E and F are ordered within US1**: F consumes E's durable receipt and recovery
  infrastructure.
- **G can begin after D** but its full independent test uses F's delivered-link
  semantics; merge it after F.
- **H can begin after D** and must merge before I because I completes permanent
  freeze behavior.
- **I depends on E-H** so its matrix proves consistent behavior across all
  implemented workflows.
- **J depends on the finalized story contracts in E-I**.
- **K depends on all prior groups** and is the only full-system/documentation
  commit.

### Within each commit group

1. Add the listed tests first and confirm the intended red failure.
2. Implement schema/models before repositories/services.
3. Implement adapters before orchestration.
4. Run the focused green gate exactly as listed.
5. Review `git diff --check`, staged scope, migration safety, localization, and
   content-safe diagnostics.
6. Create only the group's proposed commit; do not combine a failing or
   partially complete next group.

### Parallel opportunities

- Tasks marked `[P]` in a group can proceed concurrently after that group's
  prerequisites exist.
- In Group E, DB receipt tests, Mastodon adapter tests, supervisor tests, and
  mention-handler tests are independent red-test tracks.
- In Group F, domain, DB, adapter, and publication-service red tests are
  independent.
- In Groups G-H, DB, application, component, and domain red tests are
  independent.
- In Group J, fake contracts, fake transport, and harness-client tests are
  independent.
- Group K scenario authoring may be partitioned by Bot ingress, publication,
  interactive creation, and freeze, but all writers share
  `tests/e2e/instance-outage-recovery.spec.ts`; coordinate sections rather than
  editing that file concurrently.

---

## Independent Story Criteria

- **US1**: From one committed mention receipt, recover from controlled Bot-host
  stream/REST/publication failures and observe exactly one accepted product
  response without manual input.
- **US2**: From one delivered link, recover from each organizer interaction
  interruption, preserve exact bound values when allowed, and create exactly one
  event.
- **US3**: From one event deadline, recover the same private snapshot before the
  captured window or fail once at/after it, with an accurate localized public
  timeline and no partial candidates.
- **US4**: From each permanent failure class, stop immediately with one stable
  outcome while unrelated connections and operation families continue.

## Implementation Strategy

### MVP

Complete Groups A-F. This delivers the highest-priority end-to-end guarantee:
received Bot mentions and all resulting Bot publications survive recoverable
Bot-host failures without duplicate posts or manual resubmission.

### Incremental delivery

1. **A-D**: Safe queue/retry foundation.
2. **E-F**: US1 Bot boundary MVP.
3. **G**: US2 interactive organizer recovery.
4. **H**: US3 freeze recovery and timeline.
5. **I**: US4 permanent-failure consistency.
6. **J-K**: Full deterministic transport proof and maintained authorities.

## Notes

- Queue retry is reserved for unexpected job execution failure. Expected
  instance outage is a durable domain deferral that completes the current job.
- Request retry remains bounded and idempotence-aware. It never defines how long
  Worker-owned product work may wait for service recovery.
- User-visible success ends when the Bot-host instance accepts the post.
  Downstream federation to an organizer instance is outside this feature
  boundary.
- Creation-link validity is captured when the creation-link post is accepted;
  freeze recovery validity is captured at the first recoverable freeze block.
- Keep test logs, diagnostics, and artifacts free of post content, protected
  links, handles, origins, OAuth material, credentials, candidate data, raw
  provider bodies, and job payload dumps.
