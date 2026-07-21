# Tasks: Remote Organizer Support

**Input**: Design documents from `specs/003-remote-organizers/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`,
`contracts/`, and `quickstart.md`

**Tests**: This feature changes authorization, federation, persistence, and
credential lifecycle behavior. Automated tests are mandatory and are written
before each implementation slice. Every phase has a verification gate; create
the suggested commit only after that gate passes.

**Organization**: Tasks are grouped by user story. Shared security and database
invariants are completed first because every story depends on them.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel because it touches different files and does not
  depend on another unfinished task in the phase.
- **[Story]**: Maps the task to a user story from `spec.md`.
- Every task names the exact repository path it changes.

## Phase 1: Setup — Reviewed Dependency

**Purpose**: Introduce the one selected transport dependency without changing
runtime behavior.

- [X] T001 Pin `@atproto-labs/fetch-node` to exactly `0.3.5` in `packages/mastodon/package.json` and update `package-lock.json`, reviewing its license, guarded lookup behavior, Node 24 support, and transitive Undici versions against `specs/003-remote-organizers/research.md`

**Gate A — dependency review**:

```powershell
npm install
npm run typecheck --workspace @lucky-mastodon/mastodon
npm run precommit
```

Do not commit Phase 1 alone; include it in the Foundation commit after Gate B.

---

## Phase 2: Foundation — Origin Safety, Protocol Contracts, and Persistence

**Purpose**: Establish the security, identity, database, configuration, and
retry invariants that block all user-story work.

**Critical**: No remote OAuth or event behavior may be wired until this phase's
tests pass.

### Tests first

- [X] T002 [P] Add failing canonical actor/status URI and Mastodon DTO tests covering exact equality, origin derivation, same-named accounts, and missing/invalid `uri` fields in `packages/mastodon/src/public-giveaway-core.unit.test.ts`
- [X] T003 [P] Add failing origin-policy tests covering HTTPS normalization, IDNA, case, trailing dots, default ports, invalid block configuration, IP literals, every unsafe IPv4/IPv6 class, mixed DNS answers, rebinding, redirects, credential stripping, timeouts, and size limits in `packages/mastodon/src/remote-origin-policy.unit.test.ts`
- [X] T004 [P] Add failing remote-client contract tests for metadata, S256/scopes, dynamic registration, token exchange, account verification, exact-status resolution, pagination cursors, favorites, blocks, and revocation in `packages/mastodon/src/remote-instance-client.unit.test.ts`
- [X] T005 [P] Add failing stable remote outcome and retry-classification tests in `packages/domain/src/public-giveaway-core.unit.test.ts` and `packages/domain/src/public-giveaway-feedback.unit.test.ts`
- [X] T006 [P] Add failing PostgreSQL migration and repository tests for nullable legacy migration, canonical URI/home-ID uniqueness, remote registration reuse, credential states, renewal-link uniqueness, and cleanup state constraints in `packages/db/test/public-giveaway-core.integration.test.ts`
- [X] T007 [P] Add failing durable-task retry tests for `retry_pending`, lease release, deterministic `retryAt`, terminal codes, and exhausted budgets in `apps/worker/src/tasks/durable-task-executor.unit.test.ts`

### Implementation

- [X] T008 Implement runtime-validated canonical actor/status DTOs and instance-scoped identity helpers in `packages/mastodon/src/public-giveaway-core.ts`
- [X] T009 Implement normalized-origin, operator-block parsing, socket-time DNS enforcement, and bounded same-origin redirect policy in `packages/mastodon/src/remote-origin-policy.ts`
- [X] T010 Implement the guarded Mastodon metadata, registration, OAuth, identity, status, favorites, blocks, pagination, and revocation adapter in `packages/mastodon/src/remote-instance-client.ts`
- [X] T011 Export only the shared DTO, origin-policy, guarded-client, and stable adapter contracts from `packages/mastodon/src/index.ts`
- [X] T012 Implement content-free remote compatibility, authorization, and retry result types in `packages/domain/src/public-giveaway-core.ts` and `packages/domain/src/public-giveaway-feedback.ts`
- [X] T013 Extend canonical account/target fields, remote registrations, registration-bound event authorizations, renewal links, credential states, publication kinds, and task states in `packages/db/src/schema.ts`
- [X] T014 Generate the forward migration and Drizzle metadata in `packages/db/drizzle/0003_remote_organizers.sql`, `packages/db/drizzle/meta/0003_snapshot.json`, and `packages/db/drizzle/meta/_journal.json`
- [X] T015 Implement transactional canonical upserts, registration reuse, authorization lifecycle, renewal-link, and cleanup repository primitives in `packages/db/src/public-giveaway-repositories.ts`
- [X] T016 Export the new database contracts from `packages/db/src/index.ts` without exposing plaintext credentials in `packages/db/src/index.ts`
- [X] T017 Implement explicit durable retry scheduling and stable handler-error classification in `apps/worker/src/tasks/durable-task-executor.ts`
- [X] T018 Wire validated `MASTODON_BLOCKED_ORIGINS` startup parsing into `apps/web/lib/public-giveaway-runtime.ts`, `apps/worker/src/index.ts`, `compose.yaml`, `.env.example`, and `.env.staging.example`

**Gate B — foundation**:

```powershell
npm test
npm run test:integration
npm run db:migrations:check
npm run precommit
```

**Commit checkpoint**: `feat(remote-organizers): add guarded remote foundation`

---

## Phase 3: User Story 1 — Authorize a Remote Organizer (Priority: P1)

**Goal**: A remote target-post author receives a bound setup link, authorizes
on the authoritative origin with state and PKCE, and reaches the existing
confirmation form without entering a domain or post URL.

**Independent Test**: With distinct controlled Bot and organizer origins,
process one public/unlisted mention, complete OAuth as the exact actor, resolve
the exact target status, and assert that the confirmation form appears while a
wrong actor, origin, cookie, state, or status stores no event credential.

### Tests first

- [ ] T019 [P] [US1] Add failing Bot-status normalization tests for canonical `status.uri`, `account.uri`, and retained Bot-local reply IDs in `apps/worker/src/mastodon/masto-worker-adapter.unit.test.ts`
- [ ] T020 [P] [US1] Add failing remote mention tests for origin binding, block checks, compatibility probing, registration reuse, duplicate representations, bounded retry, and one setup publication in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`
- [ ] T021 [P] [US1] Add failing bound OAuth tests for metadata endpoints, PKCE exchange, complete scopes, exact actor/status verification, immediate failed-token revocation, and secret-free errors in `apps/web/lib/mastodon-oauth-client.unit.test.ts`
- [ ] T022 [P] [US1] Add failing setup-start and callback tests for state consumption, attempt-cookie binding, locale/purpose isolation, provider denial, restart, swapped callbacks, and query-parameter distrust in `apps/web/app/api/auth/mastodon/start/route.unit.test.ts` and `apps/web/app/api/auth/mastodon/callback/route.unit.test.ts`
- [ ] T023 [P] [US1] Add failing creation-flow tests for ephemeral remote attempts, pending grants, expiry, authoritative bindings, and same-instance regression in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`
- [ ] T024 [P] [US1] Add failing PostgreSQL concurrency tests for canonical remote notification/link convergence and encrypted registration reuse in `packages/db/test/public-giveaway-core.integration.test.ts`
- [ ] T025 [P] [US1] Add failing fake-service contract tests for distinct origins, OAuth metadata, app registration, PKCE, account verification, and exact-URL status search in `tests/fakes/external/src/mastodon/public-giveaway-core.unit.test.ts` and `tests/fakes/external/src/contracts.unit.test.ts`

### Implementation

- [ ] T026 [US1] Preserve canonical actor/status URIs alongside Bot-local IDs in `apps/worker/src/mastodon/masto-worker-adapter.ts`
- [ ] T027 [US1] Extend remote mention preparation through guarded compatibility, registration reuse, canonical upserts, link creation, and stable unsupported feedback in `apps/worker/src/tasks/public-giveaway-creation.ts`
- [ ] T028 [US1] Compose the trusted Bot adapter and guarded remote adapter for mention work in `apps/worker/src/index.ts`
- [ ] T029 [US1] Refactor registration/token operations into an exact-origin, PKCE-capable, injected remote OAuth client in `apps/web/lib/mastodon-oauth-client.ts`
- [ ] T030 [US1] Extend in-memory OAuth attempts and pending grants with cookie digest, purpose, registration, canonical URI, home-ID, one-time consumption, and expiry bindings in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [ ] T031 [US1] Implement browser-bound remote setup start and shared callback dispatch in `apps/web/app/api/auth/mastodon/start/route.ts` and `apps/web/app/api/auth/mastodon/callback/route.ts`
- [ ] T032 [US1] Compose registration lookup, guarded remote clients, and ephemeral stores in `apps/web/lib/public-giveaway-runtime.ts`
- [ ] T033 [US1] Render the authorized remote organizer through the existing manual/assisted confirmation page and localized recovery states in `apps/web/app/[locale]/create/[token]/page.tsx`, `packages/i18n/messages/zh-CN/web.json`, and `packages/i18n/src/web.ts`
- [ ] T034 [US1] Implement remote metadata, registration, PKCE token, verify-credentials, exact-status-search, and guarded two-origin system-test transport behavior in `tests/fakes/external/src/mastodon/router.ts`, `tests/fakes/external/src/mastodon/scenario-store.ts`, `tests/fakes/external/src/contracts.ts`, `tests/fakes/external/src/config.ts`, `tests/compose/context.ts`, `tests/compose/local-test-client.ts`, and `compose.test.yaml`
- [ ] T035 [US1] Add an isolated browser scenario that stops at the remote confirmation form and proves wrong-account and swapped-callback refusal in `tests/e2e/public-giveaway-core.spec.ts`

**Gate C — remote authorization**:

```powershell
npm test
npm run test:integration
npm run typecheck
npm run build
npm run test:system
```

**Commit checkpoint**: `feat(remote-organizers): authorize remote target authors`

---

## Phase 4: User Story 2 — Run a Remote Organizer's Giveaway (Priority: P2)

**Goal**: Confirmation atomically creates one remote event; the Worker reads
favorites and blocks only from the authoritative origin, freezes canonical
actor identities, publishes once through the Bot, and deletes the event token
after bounded revocation.

**Independent Test**: Confirm a remote event, provide favorite and block pages
on the organizer origin, advance the deadline, and assert one event, one frozen
snapshot, one draw/publication, unchanged public reproducibility data, and no
locally retained credential after cleanup.

### Tests first

- [ ] T036 [P] [US2] Add failing confirmation tests for authoritative status revalidation, prospective blocks, committed retry, stale Bot-copy refusal, and pending-token disposal in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts` and `apps/web/lib/public-giveaway-runtime.unit.test.ts`
- [ ] T037 [P] [US2] Add failing PostgreSQL tests for atomic remote confirmation, concurrent idempotency, origin-bound authorization, scheduled work, candidate actor-URI deduplication, and cleanup deletion in `packages/db/test/public-giveaway-core.integration.test.ts` and `packages/db/test/public-giveaway-result.integration.test.ts`
- [ ] T038 [P] [US2] Add failing candidate canonical-material and incremented draw-rule tests while preserving legacy snapshot results in `packages/domain/src/public-giveaway-core.unit.test.ts` and `packages/domain/src/public-giveaway-result.unit.test.ts`
- [ ] T039 [P] [US2] Add failing Worker tests for remote authorization validation, home-status reads, favorite/block pagination, actor exclusions, 5,000-candidate limit, freeze immutability, publication idempotency, and cleanup in `apps/worker/src/tasks/public-giveaway-result.unit.test.ts` and `apps/worker/src/tasks/public-giveaway-authorization.unit.test.ts`
- [ ] T040 [P] [US2] Add failing fake-service tests for origin-bound status reads, favorites, blocks, pagination, outages, and idempotent revocation in `tests/fakes/external/src/mastodon/public-giveaway-result.unit.test.ts`

### Implementation

- [ ] T041 [US2] Revalidate the exact authoritative status and pass encrypted remote authorization bindings into confirmation in `apps/web/app/[locale]/create/[token]/actions.ts` and `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [ ] T042 [US2] Extend the confirmation transaction to create one event authorization, consume the link, retain committed-retry behavior, and schedule close/publication/health work in `packages/db/src/public-giveaway-repositories.ts`
- [ ] T043 [US2] Use canonical actor URIs for new candidate material and organizer publication-limit identity, and increment the draw-rule version without rewriting legacy snapshots in `packages/domain/src/public-giveaway-core.ts`
- [ ] T044 [US2] Collect remote favorites and organizer blocks through the event origin, freeze actor-URI candidates, and preserve existing result/publication recovery in `apps/worker/src/tasks/public-giveaway-result.ts`
- [ ] T045 [US2] Implement one bounded remote revocation attempt followed by mandatory transactional ciphertext deletion in `apps/worker/src/tasks/public-giveaway-authorization.ts`
- [ ] T046 [US2] Wire remote close/freeze and cleanup task handlers while retaining trusted Bot publications in `apps/worker/src/index.ts`
- [ ] T047 [US2] Expose canonical actor-backed candidate/read-model data without leaking authorization or block data in `packages/db/src/public-giveaway-read-model.ts`
- [ ] T048 [US2] Implement organizer-origin status, favorite, block, pagination, outage, and revoke endpoints in `tests/fakes/external/src/mastodon/router.ts` and `tests/fakes/external/src/mastodon/scenario-store.ts`
- [ ] T049 [US2] Extend the typed two-origin scenario controls and snapshots for favorites, blocks, lifecycle work, and cleanup in `tests/compose/local-test-client.ts`, `tests/compose/context.ts`, and `tests/fakes/external/src/contracts.ts`
- [ ] T050 [US2] Extend the isolated E2E flow through confirmation, authoritative collection, freeze, draw, Bot publication, public inspection, and credential cleanup in `tests/e2e/public-giveaway-core.spec.ts` and `tests/compose/run.ts`

**Gate D — remote event lifecycle**:

```powershell
npm test
npm run test:integration
npm run test:coverage
npm run test:system
```

**Commit checkpoint**: `feat(remote-organizers): run and clean up remote giveaways`

---

## Phase 5: User Story 3 — Renew Remote Event Authorization (Priority: P3)

**Goal**: Invalid authorization detected 24 hours before a deadline produces
one direct, event-bound renewal link; only the original actor on the original
origin can replace the credential once.

**Independent Test**: Invalidate a remote event token, execute the health task,
complete renewal as the exact organizer, and freeze successfully; then prove
wrong-origin, wrong-account, blocked, expired, and replayed renewals leave the
existing credential unchanged.

### Tests first

- [ ] T051 [P] [US3] Add failing PostgreSQL tests for T-24 scheduling, one renewal link per event, encrypted link delivery, atomic one-time credential replacement, block checks, and callback races in `packages/db/test/public-giveaway-core.integration.test.ts`
- [ ] T052 [P] [US3] Add failing authorization-health and renewal-publication tests for valid, invalid, blocked, transient, expired, used, and idempotent cases in `apps/worker/src/tasks/public-giveaway-authorization.unit.test.ts`
- [ ] T053 [P] [US3] Add failing renewal OAuth tests for purpose isolation, exact event/actor/origin/registration binding, replacement-at-most-once, failed-token revocation, and unchanged event state in `apps/web/lib/mastodon-oauth-client.unit.test.ts` and `apps/web/app/api/auth/mastodon/callback/route.unit.test.ts`
- [ ] T054 [P] [US3] Add failing renewal entry/start accessibility and browser-binding tests in `apps/web/app/[locale]/renew/[token]/renewal-flow.unit.test.ts` and `apps/web/app/api/auth/mastodon/renew/route.unit.test.ts`
- [ ] T055 [P] [US3] Add failing fake and E2E scenarios for invalid health credentials, successful renewal, wrong actor, block-after-confirmation, replay, and freeze failure in `tests/fakes/external/src/mastodon/public-giveaway-result.unit.test.ts` and `tests/e2e/public-giveaway-core.spec.ts`

### Implementation

- [ ] T056 [US3] Implement transactional renewal-link creation, protected-token delivery lookup, and one-time authorization replacement in `packages/db/src/public-giveaway-repositories.ts`
- [ ] T057 [US3] Implement `check_event_authorization` and `publish_authorization_renewal` with bounded pre-deadline retry and prospective-block semantics in `apps/worker/src/tasks/public-giveaway-authorization.ts`
- [ ] T058 [US3] Register authorization-health and renewal-publication handlers in `apps/worker/src/index.ts`
- [ ] T059 [US3] Implement the event-bound renewal attempt start in `apps/web/app/api/auth/mastodon/renew/route.ts`
- [ ] T060 [US3] Dispatch renewal callbacks through the shared one-time attempt flow and atomically replace valid credentials in `apps/web/app/api/auth/mastodon/callback/route.ts`
- [ ] T061 [US3] Implement the localized, mobile-accessible renewal entry and flow in `apps/web/app/[locale]/renew/[token]/page.tsx` and `apps/web/app/[locale]/renew/[token]/renewal-flow.ts`
- [ ] T062 [US3] Add localized renewal warning, success, expiry, block, replay, and freeze-failure messages in `packages/i18n/messages/zh-CN/web.json`, `packages/i18n/messages/zh-CN/worker.json`, `packages/i18n/src/web.ts`, and `packages/i18n/src/worker.ts`
- [ ] T063 [US3] Implement health invalidation, renewal issuance/exchange, replay, and blocked-origin scenarios in `tests/fakes/external/src/mastodon/scenario-store.ts` and `tests/fakes/external/src/contracts.ts`
- [ ] T064 [US3] Complete the controlled renewal and freeze-failure journeys in `tests/e2e/public-giveaway-core.spec.ts` and `tests/compose/run.ts`

**Gate E — renewal**:

```powershell
npm test
npm run test:integration
npm run test:system
npm run precommit
```

**Commit checkpoint**: `feat(remote-organizers): renew event authorization`

---

## Phase 6: User Story 4 — Understand Unsupported Remote Instances (Priority: P4)

**Goal**: Unsafe, blocked, unreachable, incompatible, malformed, or
identity-inconsistent instances stop safely with localized guidance and
content-free diagnostics.

**Independent Test**: Drive every stable failure class through setup, renewal,
and post-confirmation work and assert no partial event/renewal, no privileged
request to unsafe destinations, no secret in output, and an accessible
localized recovery state.

### Tests first

- [ ] T065 [P] [US4] Add failing domain-to-Bot feedback mapping tests for all terminal and retry-exhausted remote codes in `packages/domain/src/public-giveaway-feedback.unit.test.ts` and `apps/worker/src/tasks/public-giveaway-feedback.unit.test.ts`
- [ ] T066 [P] [US4] Add failing web rendering and accessibility tests for blocked, unsafe, incompatible, unreachable, denied, malformed, expired, restart, and identity mismatch states in `apps/web/app/[locale]/create/[token]/unsupported-options.unit.test.ts`, `apps/web/components/public-giveaway/confirmation-form.component.test.tsx`, and `apps/web/app/[locale]/renew/[token]/renewal-flow.unit.test.ts`
- [ ] T067 [P] [US4] Add failing fake contract tests for unsafe DNS, cross-origin redirects, incompatible metadata, missing scopes/PKCE, denial, malformed responses, timeouts, rate limits, and outages in `tests/fakes/external/src/mastodon/public-giveaway-unsupported.unit.test.ts`
- [ ] T068 [P] [US4] Add failing system assertions that scan browser output, diagnostics, and artifacts for credential/callback leakage across remote failure scenarios in `tests/compose/assertions.ts` and `tests/e2e/public-giveaway-core.spec.ts`

### Implementation

- [ ] T069 [US4] Complete stable remote failure classification and safe recovery metadata in `packages/domain/src/public-giveaway-feedback.ts`
- [ ] T070 [US4] Publish localized unsupported feedback through the trusted Bot path with bounded retry and idempotency in `apps/worker/src/tasks/public-giveaway-feedback.ts`
- [ ] T071 [US4] Render accessible setup and renewal stopping points without exposing protected origin or provider details in `apps/web/app/[locale]/create/[token]/page.tsx` and `apps/web/app/[locale]/renew/[token]/page.tsx`
- [ ] T072 [US4] Add complete `zh-CN` compatibility, identity, recovery, and diagnostic-safe mappings in `packages/i18n/messages/zh-CN/web.json`, `packages/i18n/messages/zh-CN/worker.json`, `packages/i18n/src/web.ts`, and `packages/i18n/src/worker.ts`
- [ ] T073 [US4] Implement deterministic unsafe, redirect, metadata, denial, malformed, rate-limit, and outage scenarios in `tests/fakes/external/src/mastodon/router.ts`, `tests/fakes/external/src/mastodon/scenario-store.ts`, and `tests/fakes/external/src/contracts.ts`
- [ ] T074 [US4] Exercise every unsupported-instance stopping point and secret-leak assertion in `tests/e2e/public-giveaway-core.spec.ts` and `tests/compose/run.ts`

**Gate F — unsupported and recovery behavior**:

```powershell
npm test
npm run test:integration
npm run test:coverage
npm run test:system
```

**Commit checkpoint**: `feat(remote-organizers): handle unsupported remote instances`

---

## Phase 7: Polish, Operations, and Release Gates

**Purpose**: Complete deterministic deployment wiring, documentation,
maintainer guidance, regression verification, and bounded live evidence.

- [ ] T075 [P] Add regression assertions proving the two-origin transport bypass cannot activate in production configuration in `tests/compose/harness.unit.test.ts`, `tests/fakes/external/src/external-fakes.unit.test.ts`, and `tests/compose/validation.env`
- [ ] T076 [P] Add regression coverage for unchanged same-instance authorization, confirmation, freeze, publication, and cleanup in `tests/e2e/public-giveaway-core.spec.ts` and `packages/db/test/public-giveaway-core.integration.test.ts`
- [ ] T077 [P] Update product intent, supported behavior, and architecture authority in `doc/init/prd.md`, `doc/init/spec.md`, and `doc/init/tech.md`
- [ ] T078 [P] Document two-origin automation, dependency review, live compatibility evidence, and suite boundaries in `doc/testing.md` and `doc/validation/remote-organizers.md`
- [ ] T079 [P] Document block configuration, migration order, outbound-network defense, diagnostics, recovery, and credential cleanup in `doc/operations/compose.md`, `.env.example`, and `.env.staging.example`
- [ ] T080 [P] Update repository, web, Worker, package, and localization ownership guidance in `AGENTS.md`, `apps/web/AGENTS.md`, `apps/worker/AGENTS.md`, `packages/AGENTS.md`, and `packages/i18n/AGENTS.md`
- [ ] T081 Verify the production and isolated Compose configurations and complete the automated release gate defined in `specs/003-remote-organizers/quickstart.md`
- [ ] T082 Perform the bounded two-live-instance Mastodon 4.3+ compatibility exercise and record only content-free evidence in `doc/validation/remote-organizers.md`
- [ ] T083 Update implemented scope and roadmap status only after T081 and T082 pass in `README.md` and `AGENTS.md`

**Gate G — merge/release**:

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet
npm run test:all
```

If the bounded live exercise is intentionally deferred from merge, record that
residual release gate explicitly in `doc/validation/remote-organizers.md` and do
not mark the README roadmap complete.

**Commit checkpoint**: `docs(remote-organizers): complete verification and operations guidance`

---

## Dependencies and Execution Order

### Phase dependencies

```text
Phase 1 Setup
    -> Phase 2 Foundation
        -> Phase 3 US1 Authorization
            -> Phase 4 US2 Event Lifecycle
                -> Phase 5 US3 Renewal

        -> Phase 6 US4 Unsupported/Recovery

US2 + US3 + US4
    -> Phase 7 Polish and Release
```

- **Phase 1** has no dependency.
- **Phase 2** depends on Phase 1 and blocks every user story.
- **US1** depends on the complete Foundation.
- **US2** depends on US1 because an event requires a verified pending grant.
- **US3** depends on US2 because renewal is event-bound.
- **US4** depends only on the Foundation for its core mappings, but its E2E
  coverage must be rebased on the completed US1–US3 routes before Gate F.
- **Phase 7** depends on all selected user stories.

### Within each phase

1. Complete the listed test tasks and confirm they fail for the intended
   missing behavior.
2. Implement models and shared adapters before app workflows.
3. Implement repository transactions before callers that depend on them.
4. Run the phase gate and fix failures.
5. Create the suggested checkpoint commit only when the working tree contains
   the complete, passing phase.

## Parallel Opportunities

- In Foundation, Mastodon, domain, database, and Worker retry tests T002–T007
  can be authored independently.
- In US1, Worker ingestion, web OAuth, database concurrency, and fake-contract
  tests T019–T025 can proceed in parallel before integration.
- In US2, confirmation, persistence, domain draw, Worker collection, and fake
  tests T036–T040 are separate initial workstreams.
- In US3, database, Worker, web callback, renewal UI, and fake tests T051–T055
  can proceed in parallel.
- US4 domain/Bot mapping, web accessibility, fake scenarios, and leak checks
  T065–T068 can proceed in parallel after Foundation.
- Documentation tasks T077–T080 can proceed in parallel after behavior and
  configuration stabilize.

## Parallel Example: User Story 1

```text
Workstream A: T019 -> T026 -> T027 -> T028
Workstream B: T021 -> T022 -> T023 -> T029 -> T030 -> T031 -> T032 -> T033
Workstream C: T024 -> database behavior already established by T013-T016
Workstream D: T025 -> T034 -> T035
Integration: Gate C
```

## Parallel Example: User Story 2

```text
Workstream A: T036 -> T041
Workstream B: T037 -> T042 -> T047
Workstream C: T038 -> T043
Workstream D: T039 -> T044 -> T045 -> T046
Workstream E: T040 -> T048 -> T049 -> T050
Integration: Gate D
```

## Implementation Strategy

### Security foundation first

Complete Phases 1–2 as one review unit. Do not temporarily expose a generic
server-side fetch route or accept browser-supplied origins while later safety
work is pending.

### Authorization milestone

Phase 3 is independently demonstrable and proves the hardest trust boundary,
but it is not a production-complete remote giveaway by itself.

### Recommended MVP

The meaningful MVP is **Phases 1–4 (US1 + US2)**: a remote organizer can
authorize and complete a giveaway, including credential cleanup. Renewal and
the expanded failure matrix remain later increments, but existing failure
behavior must still fail closed.

### Incremental delivery

1. Foundation commit: guarded transport, identity contracts, persistence, and
   retry semantics.
2. US1 commit: remote author authorization reaches confirmation.
3. US2 commit: remote giveaway completes and credentials are cleaned up.
4. US3 commit: event-bound renewal.
5. US4 commit: complete unsupported-instance and recovery matrix.
6. Documentation commit: operations, release gates, and compatibility evidence.

## Notes

- `[P]` means different files and no dependency on an unfinished task; tasks
  that converge on shared runtime or repository files are intentionally
  sequential.
- Durable task payloads contain internal IDs only.
- Tests and fakes must never contact live Mastodon, drand, model services,
  developer databases, developer `.env` files, or persistent Compose volumes.
- Never log or fixture client secrets, access tokens, callback parameters,
  target content, candidate identities, or organizer block data.
- Each normalized HTTPS origin is a separate instance; cross-origin redirects
  and domain migration are unsupported.
