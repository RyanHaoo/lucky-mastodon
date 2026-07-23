# Tasks: Unified Mastodon Organizer Lifecycle

**Input**: Design artifacts in `specs/003-remote-organizers/`
**Branch**: `003-remote-organizers` is retained as a historical identifier.

**Execution rule**: Complete tasks in ID order within each gate. Write and run
the listed tests before implementation. Do not create a checkpoint commit until
the complete gate passes. Automated work stopped after Gate 4; Gate 5 proceeded
only after explicit staging authorization.

## Gate 0 — Decision-Complete Design

**Goal**: Replace the two-mode design with one organizer lifecycle and define
the approved identity fallback, reset migration, and authorization boundary.

- [X] T001 Rewrite unified product behavior and clarification decisions in `specs/003-remote-organizers/spec.md`
- [X] T002 Record connection, identity fallback, WebFinger display, transport, and migration decisions in `specs/003-remote-organizers/research.md`
- [X] T003 Define global identities, origin-scoped representations, non-null bindings, constraints, and transitions in `specs/003-remote-organizers/data-model.md`
- [X] T004 Update configuration and Mastodon protocol boundaries in `specs/003-remote-organizers/contracts/configuration.md` and `specs/003-remote-organizers/contracts/remote-mastodon.md`
- [X] T005 Update connection-bound browser and durable-task interfaces in `specs/003-remote-organizers/contracts/web.md` and `specs/003-remote-organizers/contracts/worker-tasks.md`
- [X] T006 Replace implementation sequencing and validation guidance in `specs/003-remote-organizers/plan.md` and `specs/003-remote-organizers/quickstart.md`
- [X] T007 Replace the historical completed task list with the unified staged checklist in `specs/003-remote-organizers/tasks.md`
- [X] T008 Run the requirements checklist and non-destructive Speckit analysis against `specs/003-remote-organizers/` and resolve every high-impact inconsistency before committing

**Gate**: no unresolved clarification, nullable-registration mode, or
local/remote business rule remains in the design artifacts.

**Commit checkpoint**: `docs(federation): specify unified organizer instance model`

---

## Gate 1 — Identity and Instance-Connection Foundation

**Purpose**: Build the blocking persistence and protocol foundation without
changing the complete organizer journey yet.

### Tests first

- [X] T009 [P] Add failing tests for canonical actor/status identity, origin-scoped numeric fallback, later URI attachment, and rebinding refusal in `packages/mastodon/src/public-giveaway-core.unit.test.ts`
- [X] T010 [P] Add failing tests for qualified `acct` normalization using `/api/v2/instance` `domain` in `packages/mastodon/src/remote-instance-client.unit.test.ts`
- [X] T011 [P] Add failing origin-policy tests for configured-origin blocklist rejection and normalized connection uniqueness in `packages/mastodon/src/remote-origin-policy.unit.test.ts`
- [X] T012 [P] Add failing PostgreSQL tests for connection uniqueness, concurrent representation upserts, collision refusal, and later canonical-URI attachment in `packages/db/test/public-giveaway-core.integration.test.ts`
- [X] T013 [P] Add failing credential-boundary tests proving configured secrets remain environment-owned and dynamic secrets remain encrypted in `packages/db/src/public-giveaway-security.unit.test.ts` and `apps/web/lib/public-giveaway-runtime.unit.test.ts`

### Implementation

- [X] T014 Introduce the opaque instance-connection registry and account/status representation tables beside the explicitly transitional schema in `packages/db/src/schema.ts`
- [X] T015 Implement canonical-first, representation-second concurrency-safe account and target upserts with terminal collision results in `packages/db/src/public-giveaway-repositories.ts`
- [X] T016 Expose global account/target identity and connection-bound repository DTOs in `packages/db/src/index.ts` and `packages/db/src/public-giveaway-read-model.ts`
- [X] T017 Add canonical/fallback identity and fully qualified account normalization contracts beside the transitional organizer classifier in `packages/mastodon/src/public-giveaway-core.ts`
- [X] T018 Generalize origin normalization and guarded client naming without weakening DNS/redirect safety in `packages/mastodon/src/remote-origin-policy.ts` and `packages/mastodon/src/remote-instance-client.ts`
- [X] T019 Implement configured and dynamically registered providers behind one additive connection resolver in `apps/web/lib/public-giveaway-runtime.ts`, with shared/database primitives ready for Worker consumption in Gate 2
- [X] T020 Reject startup when the normalized configured Bot origin appears in `MASTODON_BLOCKED_ORIGINS` in `apps/web/lib/public-giveaway-runtime.ts` and `apps/worker/src/index.ts`
- [X] T021 Add `/api/v2/instance` domain loading and bare-handle qualification to the shared event client in `packages/mastodon/src/remote-instance-client.ts`
- [X] T022 Run `npm test`, `npm run test:integration`, `npm run typecheck`, and `npm run db:migrations:check`; fix Gate 1 failures without removing transitional projections

**Commit checkpoint**: `refactor(identity): add unified Mastodon instance representations`

---

## Gate 2 — User Story 1: Unified Ingestion and Creation OAuth (P1)

**Goal**: An organizer reaches confirmation through the same connection-bound
workflow whether their origin equals or differs from the Bot origin.

**Independent test**: Parameterize one creation contract over both origin
placements and require identical success, identity refusal, and recovery
results.

### Tests first

- [X] T023 [P] [US1] Add failing parameterized mention-ingestion tests for configured-origin and other-origin organizers in `apps/worker/src/tasks/public-giveaway-creation.unit.test.ts`
- [X] T024 [P] [US1] Add failing creation-flow tests for canonical matching, representation fallback, target revalidation, wrong account, swapped callback, replay, expiry, denial, and insufficient scope in `apps/web/app/[locale]/create/[token]/create-flow.unit.test.ts`
- [X] T025 [P] [US1] Add failing route tests for connection-bound state, browser nonce, purpose isolation, callback replay, and the same-instance callback regression in `apps/web/app/api/auth/mastodon/start/route.unit.test.ts` and `apps/web/app/api/auth/mastodon/callback/route.unit.test.ts`
- [X] T026 [P] [US1] Add failing runtime tests proving both configured and dynamic providers satisfy one event-client interface in `apps/web/lib/public-giveaway-runtime.unit.test.ts`
- [X] T027 [P] [US1] Add failing PostgreSQL tests for non-null creation-link connections, authoritative representations, duplicate notification convergence, and one-event target uniqueness in `packages/db/test/public-giveaway-core.integration.test.ts`

### Implementation

- [X] T028 [US1] Remove `OrganizerInstanceClassification`, `classifyOrganizerInstance`, and organizer origin comparison from notification normalization in `packages/mastodon/src/public-giveaway-core.ts`
- [X] T029 [US1] Resolve one authoritative source connection and persist Bot-observed plus source representations for every accepted mention in `apps/worker/src/tasks/public-giveaway-creation.ts`
- [X] T030 [US1] Replace remote-only preparation with one connection provisioning path while retaining guarded transport failures in `apps/worker/src/index.ts`
- [X] T031 [US1] Bind creation OAuth attempts and pending grants to connection, organizer ID, target ID, purpose, and browser nonce in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [X] T032 [US1] Resolve OAuth authorize/exchange/verification through the opaque connection in `apps/web/lib/mastodon-oauth-client.ts` and `apps/web/lib/public-giveaway-runtime.ts`
- [X] T033 [US1] Match returned organizers by canonical URI or exact bound representation and revalidate the authoritative target through the event client in `apps/web/app/[locale]/create/[token]/create-flow.ts`
- [X] T034 [US1] Persist connection-bound authorization and target representation during atomic confirmation in `packages/db/src/public-giveaway-repositories.ts`
- [X] T035 [US1] Replace remote-specific business result codes with instance/identity results and update localized mappings in `packages/domain/src/public-giveaway-feedback.ts`, `packages/i18n/messages/zh-CN/web.json`, and `packages/i18n/messages/zh-CN/worker.json`
- [X] T036 [US1] Run focused Worker/web/database tests and `npm run precommit`; verify the former same-instance callback regression stays green

**Commit checkpoint**: `refactor(organizers): unify creation and OAuth across instances`

---

## Gate 3 — Unified Event Lifecycle and Fresh Baseline

### User Story 2 — Run the Giveaway (P2)

**Independent test**: Complete freeze, candidate exclusion, draw, publication,
revocation, and cleanup under both organizer-origin placements using the same
contract cases.

#### Tests first

- [X] T037 [P] [US2] Add failing parameterized freeze tests for organizer/target verification, favorites, blocks, fallback identities, candidate limits, and immutable snapshots in `apps/worker/src/tasks/public-giveaway-result.unit.test.ts`
- [X] T038 [P] [US2] Add failing authorization-cleanup tests for configured and dynamic providers, idempotent revoke, unconfirmed revoke, and mandatory ciphertext deletion in `apps/worker/src/tasks/public-giveaway-authorization.unit.test.ts`
- [X] T039 [P] [US2] Add failing PostgreSQL tests for account-based exclusions, representation deduplication, canonical-or-fallback draw material, and transactional cleanup in `packages/db/test/public-giveaway-result.integration.test.ts`
- [X] T040 [P] [US2] Add failing domain tests for stable fallback draw material and unchanged reproducibility semantics in `packages/domain/src/public-giveaway-result.unit.test.ts`

#### Implementation

- [X] T041 [US2] Resolve organizer, target, favorites, and blocks exclusively through the event connection in `apps/worker/src/tasks/public-giveaway-result.ts`
- [X] T042 [US2] Upsert candidate accounts and representations, exclude by internal account ID, and freeze canonical-or-fallback material in `packages/db/src/public-giveaway-repositories.ts`
- [X] T043 [US2] Preserve public reproducibility while exposing only global account identity in `packages/db/src/public-giveaway-read-model.ts` and `packages/domain/src/public-giveaway-core.ts`
- [X] T044 [US2] Revoke every event token through the connection resolver and delete ciphertext in a finally-style transaction in `apps/worker/src/tasks/public-giveaway-authorization.ts`
- [X] T045 [US2] Wire connection-bound freeze and cleanup handlers while retaining Bot-only Masto.js publication in `apps/worker/src/index.ts`

### User Story 3 — Validate and Renew Authorization (P3)

**Independent test**: Invalidate one event token for each organizer-origin
placement, run T-24 health, renew once as the bound organizer, and freeze; prove
wrong account and replay never replace the credential.

#### Tests first

- [X] T046 [P] [US3] Add failing health tests for valid, invalid, transient, blocked-after-confirmation, and exact T-24 behavior through one provider contract in `apps/worker/src/tasks/public-giveaway-authorization.unit.test.ts`
- [X] T047 [P] [US3] Add failing renewal tests for connection/organizer binding, canonical fallback, wrong account, expiry, replay, and atomic replacement in `apps/web/app/[locale]/renew/[token]/renewal-flow.unit.test.ts`
- [X] T048 [P] [US3] Add failing route tests for renewal purpose isolation and connection-bound callback state in `apps/web/app/api/auth/mastodon/renew/route.unit.test.ts` and `apps/web/app/api/auth/mastodon/callback/route.unit.test.ts`
- [X] T049 [P] [US3] Add failing PostgreSQL tests for universal T-24 scheduling, idempotent renewal-link creation, replacement races, and credential preservation on refusal in `packages/db/test/public-giveaway-core.integration.test.ts`

#### Implementation

- [X] T050 [US3] Require non-null connection bindings and schedule health for every qualifying event in `packages/db/src/public-giveaway-repositories.ts`
- [X] T051 [US3] Validate every event authorization through the connection provider and create at most one renewal warning in `apps/worker/src/tasks/public-giveaway-authorization.ts`
- [X] T052 [US3] Remove configured/dynamic mode branches from renewal entry, start, callback, and credential replacement in `apps/web/app/[locale]/renew/[token]/renewal-flow.ts`
- [X] T053 [US3] Resolve renewal clients by connection ID and apply setup block policy without interrupting existing-token freeze in `apps/web/lib/public-giveaway-runtime.ts`
- [X] T054 [US3] Generalize renewal and freeze-failure copy without exposing connection details in `packages/i18n/messages/zh-CN/web.json` and `packages/i18n/messages/zh-CN/worker.json`

### Baseline and Gate

- [X] T055 Add a migration snapshot test for the final unified schema before replacing history in `packages/db/src/index.unit.test.ts`
- [X] T056 Replace `packages/db/drizzle/0000_public_giveaway_core.sql` through `packages/db/drizzle/0003_remote_organizers.sql` and `packages/db/drizzle/meta/` with one generated fresh baseline; add no conversion or backfill
- [X] T057 Remove transitional nullable registration fields, legacy repository projections, and obsolete local/remote symbols from `packages/db/src/schema.ts`, `packages/db/src/public-giveaway-repositories.ts`, `apps/web/app/[locale]/create/[token]/create-flow.ts`, and `apps/worker/src/tasks/public-giveaway-result.ts`
- [X] T058 Run `npm test`, `npm run test:integration`, `npm run precommit`, and `npm run db:migrations:check`; inspect the baseline for complete constraints and no secrets

**Commit checkpoint**: `refactor(lifecycle): unify authorization renewal and giveaway execution`

---

## Gate 4 — Unsupported Paths, System Proof, and Authority Docs

### User Story 4 — Understand Unsupported Instances (P4)

**Independent test**: Each unsafe, blocked, unreachable, incompatible,
malformed, or identity-inconsistent behavior stops safely for either origin
placement without partial state or secret-bearing output.

#### Tests first

- [X] T059 [P] [US4] Add failing stable failure-mapping tests without local/remote business codes in `packages/domain/src/public-giveaway-feedback.unit.test.ts` and `apps/worker/src/tasks/public-giveaway-feedback.unit.test.ts`
- [X] T060 [P] [US4] Add failing accessible setup/renewal recovery tests for blocked, unsafe, incompatible, unavailable, malformed, denied, and identity-mismatch outcomes in `apps/web/app/[locale]/create/[token]/unsupported-options.unit.test.ts` and `apps/web/app/[locale]/renew/[token]/renewal-flow.unit.test.ts`
- [X] T061 [P] [US4] Add failing guarded-protocol tests parameterized independently from organizer origin in `tests/fakes/external/src/mastodon/public-giveaway-unsupported.unit.test.ts`

#### Implementation

- [X] T062 [US4] Generalize compatibility and identity failures while keeping transport-only guarded error detail below the business boundary in `packages/domain/src/public-giveaway-feedback.ts` and `apps/worker/src/tasks/public-giveaway-feedback.ts`
- [X] T063 [US4] Render localized, accessible stopping states with no protected origin/provider detail in `apps/web/app/[locale]/create/[token]/page.tsx` and `apps/web/app/[locale]/renew/[token]/page.tsx`

### System and documentation

- [X] T064 [P] Decouple `organizerOrigin` from behavior and remove `remote-*` scenario classification in `tests/fakes/external/src/contracts.ts`, `tests/fakes/external/src/mastodon/scenario-store.ts`, and `tests/compose/local-test-client.ts`
- [X] T065 [P] Parameterize configured-origin and other-origin creation, renewal, freeze, cleanup, fallback, and failure journeys in `tests/e2e/public-giveaway-core.spec.ts` and `tests/compose/run.ts`
- [X] T066 [P] Extend diagnostic/artifact assertions to reject credentials, callbacks, target content, candidate identities, and organizer blocks in `tests/compose/assertions.ts` and `tests/compose/harness.unit.test.ts`
- [X] T067 [P] Update product intent, supported behavior, and architecture authority in `doc/init/prd.md`, `doc/init/spec.md`, and `doc/init/tech.md`
- [X] T068 [P] Update suite boundaries, reset migration, connection configuration, diagnostics, and recovery operations in `doc/testing.md`, `doc/operations/compose.md`, and `doc/validation/remote-organizers.md`
- [X] T069 [P] Update repository/component ownership and current-state guidance in `AGENTS.md`, `apps/web/AGENTS.md`, `apps/worker/AGENTS.md`, and `packages/AGENTS.md`
- [X] T070 At the Gate 4 checkpoint, update `README.md` to describe the unified organizer lifecycle while leaving the separately authorized live gate outstanding
- [X] T071 Run both Compose configuration validations and `npm run test:all`; perform the static removed-symbol scan and secret-free artifact review defined in `specs/003-remote-organizers/quickstart.md`

**Commit checkpoint**: `test(federation): prove unified organizer lifecycle`

---

## Gate 5 — Separately Authorized Staging Evidence (Complete)

**Status**: Separately authorized and user-confirmed on 2026-07-23. No staging
mutation, live contact, or OAuth was performed as part of T001–T071; the later
controlled procedure and evidence limits are documented in
`specs/003-remote-organizers/quickstart.md`.

- [X] T072 After a separately authorized deployment and user-confirmed live checks, record content-free revision/version/timestamp/pass-fail evidence in `doc/validation/remote-organizers.md`
- [X] T073 After T072 is confirmed, mark live validation and roadmap status in `README.md` and `AGENTS.md`

**Commit checkpoint**: `docs(release): record unified organizer staging validation`

---

## Dependencies and Parallel Work

```text
Gate 0 design
  -> Gate 1 identity/connection foundation
    -> Gate 2 creation OAuth (US1)
      -> Gate 3 event lifecycle (US2 + US3)
        -> Gate 4 unsupported paths + system/docs (US4)
          -> Gate 5 separately authorized live evidence
```

- Gate 1 blocks every user story. Its independent Mastodon, database, and
  credential-boundary tests marked `[P]` may be written concurrently.
- Gate 2 is one independently demonstrable creation increment.
- Within Gate 3, US2 and US3 tests may be authored concurrently, but the shared
  repository/runtime implementation and baseline migration remain sequential.
- Gate 4 fake/system work starts only after transitional business modes are
  removed. Documentation may proceed in parallel once behavior stabilizes.
- `[P]` never authorizes concurrent edits to the same file.

## Implementation Strategy

1. Preserve a compiling transitional projection only through Gates 1–2.
2. At each story gate, confirm new tests fail for the intended missing behavior
   before implementation, then run the full listed gate.
3. Squash migrations only after lifecycle consumers use the final schema.
4. Keep each checkpoint commit independently buildable and limited to its gate.
5. Stop after Gate 4. Gate 5 begins only with separate explicit authorization;
   this condition was satisfied before the completed live exercise.

## Safety Notes

- Durable task payloads contain internal IDs only.
- Tests use isolated fakes/PostgreSQL and never live services, developer `.env`,
  developer databases, or persistent Compose volumes.
- Never log or fixture OAuth secrets/tokens, callback parameters, post content,
  candidate identities, or organizer block data.
- Reset approval applies to local/staging data strategy, not to an unverified
  target. Any eventual staging reset must resolve and display the exact target
  before mutation.
