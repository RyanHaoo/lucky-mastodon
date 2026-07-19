# Implementation Plan: Assisted Public Giveaway Creation

**Branch**: `002-assisted-giveaway-creation` | **Date**: 2026-07-19 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-assisted-giveaway-creation/spec.md`

## Summary

Extend the implemented same-instance public/unlisted creation flow with a polished explicit form, a one-option favorite/star eligibility selector, automatic region-aware timezone selection, deadline preview and validation, and optional model-assisted prefilling. The web application owns the interactive form and synchronous model request; PostgreSQL owns durable per-creation-link request accounting and transactional confirmation idempotency; model prompts, completions, and field provenance remain transient. A committed-but-unacknowledged confirmation retry returns the same stored giveaway without duplicating authorization or durable work. Hoster configuration supplies a provider-neutral endpoint, model, credential, privacy declaration, request limit, and timeout. Deterministic unit, concurrent PostgreSQL integration, component, and isolated Compose tests use a controlled local model-service fake and never contact live providers.

## Technical Context

**Language/Version**: TypeScript on Node.js 24; Next.js 16 App Router and React 19 for web; latest TypeScript 7 `tsc` executable with TypeScript 6 retained for Next.js compiler compatibility.

**Primary Dependencies**: Existing Next.js, React, next-intl, shadcn/ui source components on Radix UI, Lucide, Drizzle ORM, node-postgres, `sanitize-html`, Vitest, Testing Library, Playwright, Testcontainers, and Docker Compose; add AI SDK Core (`ai`), `@ai-sdk/openai-compatible`, Luxon 3.7.2, and `@types/luxon` only to `apps/web`. Native `Intl` supplies the supported IANA catalog, and a checked-in CLDR-derived `zh-CN` resource supplies localized exemplar-city labels, so no runtime timezone-data package is added.

**Storage**: PostgreSQL through `packages/db` for a durable, atomic AI-request count on the existing creation-link boundary. Prompts, completions, form drafts, field provenance, browser timezone state, and timeout state are not persisted.

**Testing**: Vitest Node unit and React component projects, concurrent PostgreSQL integration tests with Testcontainers, static checks through repository scripts, and the existing isolated Playwright/Compose system harness extended with a deterministic local model-service fake and lost-response retry scenario. Automation contacts no live Mastodon, drand, or model service.

**Target Platform**: Single-host Docker Compose deployment with one web container, exactly one Worker container, and PostgreSQL, built from one source revision and application version. The configurable model service is external to the baseline stack.

**Project Type**: npm-workspaces web application plus long-running Worker and shared TypeScript packages; this feature changes web, database, localization, shared Mastodon ingestion, the Worker's existing creation-ingestion mapping, external fakes, system tests, and deployment documentation without adding an application or package.

**Performance Goals**: AI and confirmation actions acknowledge pending state within one second. A model request defaults to a 15-second bounded wait and may be hoster-configured. Manual fields remain usable where safe while assistance is pending, and creation confirmation does not wait for Worker publication.

**Constraints**: Same-instance public/unlisted creation only; favorite/star remains the sole implemented but explicitly selected eligibility rule; browser timezone is automatically selected with `Asia/Shanghai` fallback; all region-aware zones remain selectable; prompts contain only normalized content-warning and visible-body text; no media or multimodal processing; no prompt/completion persistence; five model requests per creation link by default; provider-neutral hoster configuration and zero-retention/no-training declaration; all user-visible text from `zh-CN` catalogs.

**Scale/Scope**: One Bot and one Worker per deployment, one event and one AI-request budget per creation link/target post, winner count 1 to 20, title up to 200 characters, hundreds of region-aware timezone options, and at most the hoster-configured number of short synchronous model requests before event creation.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Community self-hosting**: PASS. The model endpoint, model, and credential are hoster-selected and provider-neutral; manual creation remains complete when model assistance is unconfigured or unavailable. The standard Compose stack gains configuration only and no mandatory hosted control plane.
- **Fediverse transparency and privacy**: PASS. Only public/unlisted target-post text explicitly disclosed to the organizer is sent, media and authorization material are excluded, prompts/completions are not persisted, the hoster declares zero retention/no training, inherited visibility is immutable, and all new copy is localized.
- **Automated verification**: PASS. The plan assigns deterministic unit/component coverage, real PostgreSQL integration for request accounting, and isolated Compose coverage with a local fake model service. No automated test contacts live Mastodon, drand, model providers, developer databases, `.env`, or persistent volumes.
- **Architecture boundaries**: PASS. Interactive model assistance stays in web; PostgreSQL semantics stay in `packages/db`; shared Mastodon contracts expose only upstream status data; the Worker retains ownership of ingestion and only maps the newly required snapshot fields; shared packages do not import apps; the exactly-one-Worker contract remains unchanged; runtime dependencies belong to the importing workspace.
- **Contributor and agent maintainability**: PASS. The plan includes authoritative product/technical/testing updates, web and localization guidance, tracked environment examples, Compose operations, diagnostics without prompt content, and reusable contracts for the new external boundary.

## Project Structure

### Documentation (this feature)

```text
specs/002-assisted-giveaway-creation/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── configuration.md
│   ├── model-service.md
│   └── web.md
└── tasks.md              # Created later by /speckit-tasks
```

### Source Code (repository root)

```text
apps/web/
├── app/[locale]/create/[token]/
│   ├── actions.ts                      # Confirmation and AI-assistance actions
│   ├── create-flow.ts                  # Authorization, validation, and creation orchestration
│   ├── create-flow.unit.test.ts        # Action contracts, validation, and failure boundaries
│   └── page.tsx                        # Authorized page composition and hoster capability state
├── components/public-giveaway/
│   ├── confirmation-form.tsx           # Draft provenance, selectors, preview, pending/error UX
│   ├── confirmation-form.component.test.tsx
│   ├── timezone-combobox.tsx           # Controlled offset-first timezone selection
│   └── timezone-combobox.component.test.tsx
├── components/ui/                      # Owned shadcn selector/combobox primitives
├── lib/
│   ├── model-service.ts                # Server-only compatible model adapter
│   ├── model-service.unit.test.ts
│   ├── public-giveaway-runtime.ts      # Fail-closed optional model configuration
│   ├── public-giveaway-runtime.unit.test.ts
│   ├── timezones.ts                    # Catalog, labels, and strict wall-time resolution
│   └── timezones.unit.test.ts
├── scripts/evaluate-model.ts           # Explicit live-model compatibility evaluation only
├── AGENTS.md                           # Web runtime, test, and model-boundary guidance
└── package.json                        # Web-only runtime dependencies

apps/worker/
├── AGENTS.md                           # Updated ingestion guidance
└── src/
    ├── mastodon/masto-worker-adapter.ts # Content-warning/publication-time mapping
    ├── mastodon/masto-worker-adapter.unit.test.ts
    ├── tasks/public-giveaway-creation.ts # Complete target-post snapshot persistence
    └── tasks/public-giveaway-creation.unit.test.ts

packages/
├── AGENTS.md                           # Shared ownership guidance
├── db/
│   ├── drizzle/
│   │   ├── 0002_assisted_giveaway_creation.sql # Snapshot and attempt-count migration
│   │   └── meta/                       # Generated schema snapshot and journal update
│   ├── src/
│   │   ├── schema.ts                   # Post snapshot and durable per-link attempt count
│   │   └── public-giveaway-repositories.ts # Atomic attempt and confirmation recovery
│   └── test/public-giveaway-core.integration.test.ts # Concurrent confirmation proof
├── i18n/
│   ├── messages/zh-CN/web.json         # Form, disclosure, status, and validation copy
│   ├── src/
│   │   ├── web.ts                      # Public web-catalog/timezone accessor
│   │   └── timezones/
│   │       └── zh-CN-exemplar-cities.ts # Version-pinned CLDR-derived labels
│   ├── src/catalogs.unit.test.ts
│   ├── AGENTS.md                       # Catalog data and attribution guidance
│   └── THIRD_PARTY_NOTICES.md          # CLDR source and Unicode-3.0 notice
└── mastodon/
    └── src/
        ├── public-giveaway-core.ts     # Shared status DTO and normalized snapshot fields
        └── public-giveaway-core.unit.test.ts

tests/
├── compose/
│   ├── context.ts                      # Fake endpoint and web-only environment wiring
│   ├── run.ts                          # Assisted and manual-fallback system scenarios
│   └── validation.env                  # Deterministic non-secret AI configuration
├── fixtures/model-evaluation.zh-CN.json # Ten synthetic model/prompt evaluation cases
├── e2e/public-giveaway-core.spec.ts    # Assisted success and manual fallback checkpoints
└── fakes/external/src/
    ├── app.ts                          # Fake composition
    ├── external-fakes.unit.test.ts
    └── model/                          # Controlled compatible model endpoint/scenario store

compose.yaml                            # Web-only model configuration
.env.example                            # Hoster endpoint/model/key/privacy/limit/timeout contract
.env.staging.example                    # Staging-safe hoster configuration template
package-lock.json                       # Single workspace dependency lock
doc/init/{prd,spec,tech}.md             # Authoritative intent, behavior, and architecture
doc/testing.md                          # Model fake and suite boundaries
doc/operations/compose.md               # Hoster configuration and failure inspection
README.md                               # Roadmap state after implementation and verification
AGENTS.md                               # Repository current-state and documentation-map update
```

**Structure Decision**: Extend the current npm-workspaces application in place. Web owns the form and model adapter because no other app consumes model parsing; database persistence remains in `packages/db`; localized presentation remains in `packages/i18n`; the shared Mastodon DTO and existing Worker ingestion path capture the two source fields that web must later read; protocol fakes remain in the private external-fake workspace. Do not create a shared AI package, a new application, or a Worker-side model task for a bounded organizer-requested form assist.

## Phase 0 Research

Research decisions will be recorded in [research.md](research.md). Phase 0 resolves:

- provider-neutral model transport and structured-output validation;
- request timeout, cancellation, error classification, and prompt-free diagnostics;
- plain-text Mastodon content-warning/body normalization and prompt-injection boundaries;
- durable atomic per-link request accounting and reload/concurrency behavior;
- transactional confirmation idempotency under concurrent submission and lost
  success responses;
- searchable timezone control, catalog source, localized offset-first labels, and deadline-specific DST handling;
- client draft provenance, out-of-order response suppression, accessibility, and the minimum deterministic test matrix.

## Phase 1 Design

Phase 1 will produce:

- [data-model.md](data-model.md) for persistent creation-link accounting,
  idempotent confirmation recovery, and transient form/model entities;
- [contracts/web.md](contracts/web.md) for AI-assistance and confirmation inputs, outputs, stable codes, and merge rules;
- [contracts/model-service.md](contracts/model-service.md) for the provider-neutral structured request/response boundary and failure classes;
- [contracts/configuration.md](contracts/configuration.md) for hoster environment, defaults, enablement, secret handling, and validation;
- [quickstart.md](quickstart.md) for deterministic manual, component,
  integration, and isolated Compose validation plus the explicit ten-case
  selected-model and production-prompt compatibility procedure for SC-004.

## Post-Design Constitution Check

- **Community self-hosting**: PASS. The configuration contract makes assistance
  optional, provider-neutral within an explicitly documented compatible
  protocol, and independent of a proprietary control plane. Manual creation and
  process health remain complete when assistance is disabled or invalid.
- **Fediverse transparency and privacy**: PASS. The model contract limits input
  to the disclosed normalized content warning and visible body, excludes media
  and credentials, disables telemetry, maps and discards raw provider errors,
  and persists neither prompts nor completions. Visibility and eligibility
  remain organizer-visible, locally validated rules with localized copy.
- **Automated verification**: PASS. The quickstart and contracts assign unit,
  component, real-PostgreSQL integration, accessibility, and isolated Compose
  coverage. The deterministic fake retains neither credentials nor submitted
  content, and no automated flow contacts a live external service.
- **Architecture boundaries**: PASS. Runtime dependencies are web-only;
  PostgreSQL owns atomic accounting; Mastodon supplies a shared upstream DTO;
  the Worker remains the sole ingestion owner; model interaction does not enter
  domain or Worker code; shared packages do not import apps.
- **Contributor and agent maintainability**: PASS. The design names exact
  ownership paths, stable result and failure contracts, migration behavior,
  configuration defaults, secret-safe diagnostics, validation commands, and
  required product, testing, operations, localization, and component-guide
  updates.

All Phase 0 unknowns are resolved. No post-design gate violation remains.

## Complexity Tracking

No constitution violations require justification at either gate.
