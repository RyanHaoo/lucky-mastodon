# Implementation Plan: Engagement Rule Combinations

**Branch**: `005-engagement-rule-combinations` (feature identifier; planning
does not create or switch Git branches) | **Date**: 2026-07-25 | **Spec**:
[spec.md](spec.md)

## Summary

Allow organizers to select any non-empty inclusive-OR combination of favorite,
boost, and public/unlisted direct reply. The domain will own a canonical
three-value rule set. Web will submit native checkbox values, preserve valid
selections across recoverable confirmation, and publish localized rule
summaries without allowing model assistance to modify the selection.

Worker freezing will retain one resumable cursor and traverse blocks followed
by each selected source in canonical order. Favorite and boost use Link-based
account pagination; reply uses the authenticated status-context response,
filters direct public/unlisted descendants, and waits for any pending
Mastodon async refresh. All sources converge through the existing global
account identity and observation union, so one account receives one candidacy.
New events exclude their organizer and immutable bound Bot account. Existing
favorite-only events retain their historical exclusion policy.

The final eligible union limit becomes 4,095 for every unfinished event. This
is one below Mastodon's documented authenticated context ceiling and avoids
claiming support for reply sets the API cannot completely return. Existing
frozen snapshots and results remain immutable.

## Technical Context

**Language/Version**: TypeScript on Node.js 24; Next.js 16 App Router and React
19 for web; one long-running Worker.

**Primary Dependencies**: Existing Masto.js 7.12 for the Bot channel, guarded
Fetch-based Mastodon instance adapters, Drizzle ORM 0.45, `node-postgres` 8.22,
pg-boss 12.26, next-intl 4.13, Vitest 4.1, and Playwright 1.61. No new runtime
dependency is required.

**Storage**: PostgreSQL remains the only required state service. Generated
Drizzle migrations evolve event rules, policy versioning, bound-Bot identity,
confirmation drafts, and the global candidate limit.

**Testing**: Vitest domain/unit/component tests, PostgreSQL Testcontainers
integration tests, typed external Mastodon fakes, production-container
Playwright system tests, and the existing static/coverage/Compose gates.

**Target Platform**: Self-hosted Linux containers under Docker Compose with
PostgreSQL 13 or later; project runtime remains Node.js 24.

**Project Type**: npm-workspaces web application plus exactly one long-running
Worker and shared domain, database, i18n, and Mastodon packages.

**Performance Goals**: Page favorite and boost accounts at 80 per request;
bound reply collection to a 30-second, 64-MiB decoded response and the
documented 4,096-descendant context ceiling; fail safely when that response
saturates; reject an eligible union above 4,095 as soon as the
exclusion-filtered deduplicated count proves it; resume from the exact persisted
phase without replaying completed pages.

**Constraints**: Inclusive OR only; no empty selection, AND, weighting,
multiple entries, live candidate counts, reply-body persistence, interaction
evidence, timestamp reconstruction, partial snapshots, live-service automated
tests, additional Worker, new infrastructure service, or redraw. Context has
no pagination and async refresh does not guarantee federation-global
completeness.

**Scale/Scope**: One community deployment, one bound Bot account, one Worker,
public/unlisted giveaways on configured or other supported organizer origins,
seven rule sets, at most 4,095 final eligible accounts, and existing event
publication/draw/recovery behavior.

## Constitution Check

### Pre-research gate

- **Community self-hosting — PASS**: the design uses the existing Mastodon
  REST boundary, PostgreSQL, containers, and open-source dependencies; it adds
  no hosted service or private operator knowledge.
- **Fediverse transparency and privacy — PASS**: selected rules are public and
  immutable, the frozen list remains the draw input, reply content and source
  evidence stay private and unpersisted, and user-visible text is localized.
- **Automated verification — PASS**: domain, adapter, PostgreSQL, component,
  fake-service, and isolated Compose layers own deterministic proofs; live
  Mastodon is reserved for documented manual compatibility validation.
- **Architecture boundaries — PASS**: domain owns rule policy, Mastodon owns
  transport normalization, database owns persistence and atomic progress, web
  owns interactive selection, and Worker owns collection and recovery.
- **Contributor and agent maintainability — PASS**: the plan covers generated
  migration artifacts, stable failures, typed fake controls, authoritative
  product/technical/testing docs, localization, and staging checks.

### Post-design gate

- **Community self-hosting — PASS**: all new behavior runs within the matched
  web/Worker/PostgreSQL deployment and requires no new configuration.
- **Fediverse transparency and privacy — PASS**: contracts expose only rule
  membership, OR semantics, existing public identities, and stable outcomes;
  context bodies, blocks, tokens, and raw errors cannot enter public models.
- **Automated verification — PASS**: every behavior is assigned to its lowest
  sufficient deterministic layer, with representative cross-origin system
  journeys rather than a combinatorial live-service matrix.
- **Architecture boundaries — PASS**: one sequential pg-boss task retains the
  existing cursor/transaction model; shared packages do not import apps and
  no generic rule or collection package is introduced.
- **Contributor and agent maintainability — PASS**: policy versions make
  legacy behavior explicit, existing queue task identity remains compatible,
  and the quickstart names migration, diagnostics, fake, and manual gates.

No constitution exception is required.

## Architecture and Data Flow

### Canonical rule selection

`packages/domain` defines `favorite`, `boost`, and `reply`, canonical order,
and a validated non-empty rule-set value. Web renders three unchecked native
checkboxes under one fieldset and reads repeated `eligibilityRules` values.
Unknown, malformed, repeated, or empty submissions fail before event creation;
only known selections may enter a recoverable confirmation draft.

OAuth remains before the confirmation form. All three interaction endpoints
use `read:statuses`, so rule selection does not require a rule-specific
authorization round trip. New and renewed least-privilege authorizations stop
requesting the unrelated `read:favourites` scope while existing tokens with
that additional scope remain valid. Metadata, issued token scopes, and
explicit connection policy provide confirmation-time capability checks; web
does not download a full reply context as a probe.

### Immutable event policy and compatibility

Events store canonical `eligibilityRules`, a `candidatePolicyVersion`, and the
global Account ID of the Bot bound when the creation link is prepared. New
events use `engagement_or_v1`; pre-feature rows migrate to
`legacy_favorite_v1` with `["favorite"]`. The legacy policy preserves
historical exclusions. The new policy seeds organizer and bound-Bot exclusions
before collection.

Worker startup verifies and normalizes the configured Bot account. Mention
preparation carries its global Account ID onto the creation link and binds the
Bot representation visible on the event's authoritative organizer connection.
Startup also reconciles any unused migrated creation link that lacks the
binding; confirmation treats a not-yet-reconciled link as temporarily
unavailable and preserves the form. Confirmation copies the immutable binding
to the event. Identity conflicts fail closed.

Existing active/collecting favorite-only events keep old cursor and queue
compatibility but use the new global 4,095 final limit. Existing frozen and
completed snapshots, candidate ordering, digest, randomness, and results are
not rewritten.

### One resumable interaction union

The snapshot cursor progresses deterministically:

```text
blocks -> selected favorites -> selected boosts -> selected replies -> ready
```

Unselected phases are skipped. Existing `blocks:`, `favorites:<cursor>`, and
`ready` values remain valid. Keep the durable task discriminator
`freeze_favorite_candidates` for queued-job compatibility while renaming only
internal types and handlers to rule-neutral terms.

Favorite and boost pages use the authoritative event connection, `limit=80`,
and only a validated same-origin Link `max_id` cursor. Reply context is fetched
once per attempt; descendants qualify only when `in_reply_to_id` equals the
target's authoritative Mastodon status ID and visibility is `public` or
`unlisted`. The shared adapter projects normalized authors and refresh
metadata plus a saturation signal, never reply content. A response containing
4,096 descendants is treated as incomplete even when later relationship,
visibility, identity, or exclusion filtering would leave 4,095 or fewer
candidates.

If `Mastodon-Async-Refresh` is present, Worker persists no reply observations,
defers the same `organizer_freeze` operation until at least the supplied retry
boundary, and refetches context. Recovery expiry or a permanent source failure
fails the whole snapshot. No completed source is re-read, partial observations
remain private, and no draw occurs before `ready`.

Every observed account is normalized into existing Account and
AccountRepresentation records and inserted into the one
`candidate_observations` union. Its primary key supplies cross-page,
cross-rule, and repeated-reply deduplication. Blocks plus fixed exclusions are
collected first. Page persistence reports the distinct observation count
after anti-joining exclusions; only that count is compared with 4,095, with
the domain finalizer retaining the last invariant check.

### Public presentation and verification

Public active/frozen/completed projections load the persisted rule array
rather than hardcoding favorite-only. Rule labels and an any-of summary come
from `zh-CN` web and Worker catalogs. Active pages show no live candidate
identity or count. Frozen pages keep the same public candidate list and
reproducibility material without source evidence or reply bodies.

The Bot event notification includes the same localized rule summary. Model
assistance input/output schemas continue to omit rule selection entirely.

## Project Structure

### Documentation for this feature

```text
specs/005-engagement-rule-combinations/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── mastodon.md
│   ├── web.md
│   └── worker-tasks.md
└── checklists/
    └── requirements.md
```

### Source areas

```text
apps/
├── web/app/[locale]/
│   ├── create/[token]/
│   └── giveaways/[publicId]/
└── worker/src/
    ├── index.ts
    ├── mastodon/masto-worker-adapter.ts
    └── tasks/public-giveaway-result.ts

packages/
├── domain/src/public-giveaway-core.ts
├── db/
│   ├── drizzle/
│   ├── src/schema.ts
│   ├── src/public-giveaway-security.ts
│   ├── src/public-giveaway-repositories.ts
│   ├── src/public-giveaway-read-model.ts
│   └── src/job-queue.ts
├── i18n/
│   ├── messages/zh-CN/web.json
│   └── messages/zh-CN/worker.json
└── mastodon/src/remote-instance-client.ts

tests/
├── compose/
├── e2e/
└── fakes/external/src/mastodon/

doc/
├── init/spec.md
├── init/tech.md
└── testing.md
```

**Structure Decision**: Keep the existing monorepo boundaries. Rule policy is
framework-neutral domain code; PostgreSQL owns immutable policy and cursor
state; shared Mastodon code owns bounded REST parsing; web owns form/public
rendering; Worker owns collection/recovery. No new workspace, service, or
runtime dependency is introduced.

## Implementation and Commit Gates

### Gate 0 — Decision-complete design

Complete specification, research, data model, contracts, plan, and quickstart,
including the uniform 4,095 limit and legacy policy boundary.

**Gate**: requirements checklist remains valid; no `NEEDS CLARIFICATION`,
placeholder, unversioned legacy behavior, or unresolved reply-capacity
conflict remains.

### Gate 1 — Domain, schema, and compatibility migration

Add the canonical rule-set value and 4,095 limit. Generate the Drizzle
migration for event rules, policy version, creation-link/event Bot binding,
draft schema v2, and compatible read models. Preserve old cursor/job tokens
and immutable snapshots.

**Gate**: domain tests cover seven subsets and invalid inputs; PostgreSQL
integration/migration tests cover active, collecting/delayed, frozen,
completed, and failed legacy rows; `npm run db:migrations:check` passes.

### Gate 2 — Shared Mastodon collection boundary

Add boost pagination and bounded reply-context projection, direct-parent and
visibility filters, safe Link parsing reuse, async-refresh metadata, updated
least-privilege scopes, the 30-second/64-MiB context guard, and stable
compatibility/size failures.

**Gate**: adapter tests cover boost pages, opaque cursors, reply visibility,
descendant rejection, repeated authors, async refresh, 4,096-descendant
saturation, response bounds, and permanent/recoverable classification without
retaining reply content.

### Gate 3 — Web selection and public contracts

Implement unchecked accessible checkboxes, exact canonical submission,
draft preservation, confirmation capability errors, model-assistance
isolation, public rule summaries, and localized copy.

**Gate**: unit/component tests prove every subset, invalid/tampered values,
keyboard operation, form recovery, AI omission, active redaction, frozen
presentation, and `zh-CN` catalog parity.

### Gate 4 — Worker union, recovery, and Bot publication

Generalize freeze orchestration while retaining its durable task token. Seed
policy-specific exclusions, traverse selected phases, deduplicate global
accounts, enforce the eligible 4,095 limit, wait on async refresh, and publish
the localized rule summary.

**Gate**: Worker and PostgreSQL tests prove phase resumption, cross-source
deduplication, organizer/Bot/blocked exclusions, exactly-4,095 success,
4,096 eligible-union failure, saturated-context failure even after filtering,
source failure without partial freeze, legacy behavior, one
snapshot/draw/publication, and no reply-content persistence.

### Gate 5 — System proof and authority updates

Extend typed fake controls and representative production-container journeys.
Update product, technical, testing, component guidance, and README roadmap only
after the complete behavior is implemented. Perform bounded manual staging
compatibility checks for reply context and async refresh.

**Gate**: `npm run test:all`; both Compose configuration validations;
configured- and other-origin journeys for representative rule sets; static
checks for old 5,000 limits, hardcoded `favorite_only`, ad hoc fake fetches,
reply-body persistence, raw provider leakage, and rule fields in model
assistance.

No deployment, live Mastodon mutation, branch creation, commit, or release is
authorized by this plan.

## Complexity Tracking

No constitution violation requires justification. The added event policy
version and bound-Bot references are required to preserve historical semantics
and immutable event-time identity; the existing tables and one cursor remain
the simpler collection design.
