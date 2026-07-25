# Quickstart: Engagement Rule Combinations

This guide is the implementation-verification entry point after
`/speckit-tasks`. It does not authorize a deployment, live Mastodon mutation,
branch change, commit, or release.

## Prerequisites

- Node.js 24 and the repository lockfile dependencies
- Docker with Compose
- the existing local PostgreSQL/Testcontainers setup
- Chromium installed once with `npm run test:browser:install`

No new environment variable or service is required.

## Migration Check

Install and generate/apply the feature migration through existing project
commands:

```powershell
npm install
npm run db:migrate
npm run db:migrations:check
```

The migration must prove:

- every historical event becomes `["favorite"]` with
  `legacy_favorite_v1`;
- new events require canonical rules, `engagement_or_v1`, and bound Bot;
- version-1 confirmation drafts become version 2 `["favorite"]`;
- active/collecting/delayed cursor and queued task compatibility remains;
- frozen/completed candidates, digests, winners, and publications do not
  change; and
- unfinished events use the new 4,095 limit.

Do not reset the database to avoid compatibility verification.

## Focused Development Loop

```powershell
npm run typecheck
npm test
npm run test:integration
npm run precommit
```

Use PostgreSQL integration tests for array checks, migration, cursor races,
deduplicated eligible counts, and event/snapshot idempotency. Do not substitute
an in-memory database for these behaviors.

## Required Focused Scenarios

### Rule value and creation form

- each of the seven non-empty rule sets validates and canonicalizes;
- empty, unknown, malformed, and duplicated values fail;
- all checkboxes begin unchecked and are keyboard operable;
- copy states that any selected interaction is sufficient;
- recoverable confirmation preserves known selections;
- definitive incompatibility creates no event;
- model assistance cannot read or alter the rule set.

### Collection

- favorite-only, boost-only, and reply-only account discovery;
- favorite/boost Link pagination with opaque cursors;
- public and unlisted direct replies qualify;
- descendant, private, direct, deleted/unavailable replies do not qualify;
- one account across all sources/repeated replies appears once;
- organizer, bound Bot, automatic Bot reply, and blocked accounts are excluded;
- exactly 4,095 eligible accounts freeze; 4,096 fail with no draw;
- a 4,096-descendant reply context fails as incomplete even when filtering
  would leave 4,095 or fewer eligible accounts;
- counts above the limit only before deduplication/exclusions do not fail;
- a selected-source interruption resumes its exact phase;
- pending async context refresh persists no reply observations;
- context timeout is recoverable and a decoded response above 64 MiB fails
  permanently without exposing content;
- permanent source failure exposes no partial snapshot.

### Compatibility

- pre-feature active favorite event retains favorite semantics/historical
  exclusions and freezes under the 4,095 limit;
- collecting/delayed event resumes old `blocks:` or `favorites:` cursor;
- an already queued `freeze_favorite_candidates` job remains executable;
- frozen, completed, and failed rows render unchanged;
- publication retry reuses one snapshot/result and does not redraw.

### Public presentation

- event announcement and public page show all and only selected rules;
- OR meaning is unambiguous in `zh-CN`;
- active pages reveal no live candidates/counts;
- frozen pages retain existing reproducibility material;
- no reply body, source evidence, block data, token, or raw provider error
  appears in public output or diagnostics.

## Typed Fake and System Verification

Validate Compose wiring:

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
docker compose --env-file tests/compose/validation.env --file compose.yaml --file compose.test.yaml config --quiet
```

Then run:

```powershell
npm run test:system
```

The typed local Mastodon fake must support favorite pages, boost pages, reply
context, async-refresh state, and per-source recoverable/permanent faults
through `createLocalTestClient`.

Representative production-container journeys:

- favorite-only on the configured organizer origin;
- boost-only on the other organizer origin;
- reply-only split across both origin relationships;
- all-three rules with cross-source duplicates and fixed exclusions;
- recoverable selected-source interruption followed by exact resume;
- definitive confirmation incompatibility and late permanent freeze failure.

Prove all seven subsets in domain/web tests rather than multiplying every
subset by every origin in Compose E2E.

## Full Gate

```powershell
npm run test:all
```

Before implementation completion, also verify:

- no executable 5,000-candidate limit remains;
- no public read model hardcodes `favorite_only`;
- no new authorization requests `read:favourites`;
- no selected-source branch bypasses the event connection;
- no finalization occurs before `ready`;
- no reply body/status evidence enters PostgreSQL, queue payloads, logs, fake
  state intended for artifacts, or public models;
- no ad hoc test-control fetch bypasses `createLocalTestClient`;
- `doc/init/spec.md`, `doc/init/tech.md`, `doc/testing.md`, affected
  `AGENTS.md` files, localization catalogs, and README roadmap status match the
  implemented behavior.

## Manual Mastodon Compatibility

After automated gates pass, use a controlled staging event on both configured
and other organizer origins to verify:

- `favourited_by` and `reblogged_by` Link pagination;
- context direct-parent/visibility filtering;
- behavior with and without `Mastodon-Async-Refresh`;
- least-privilege grant/renewal without `read:favourites`;
- bound Bot exclusion through the organizer connection; and
- one final result with no reply content in artifacts.

Record only stable codes, aggregate counts, timestamps, and version/config
identifiers. Do not retain post bodies, reply bodies, handles, tokens, raw
provider errors, prompts, or credentials.
