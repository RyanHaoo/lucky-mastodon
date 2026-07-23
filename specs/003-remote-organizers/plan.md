# Implementation Plan: Unified Mastodon Organizer Lifecycle

**Branch**: `003-remote-organizers` (historical name retained) | **Date**: 2026-07-22 | **Spec**: [spec.md](spec.md)

## Summary

Replace the implementation-era local/remote organizer split with one organizer
lifecycle. Business workflows bind every creation link, OAuth attempt, event,
renewal, and durable task to an opaque Mastodon instance connection. The
configured Bot origin and dynamically registered origins differ only inside
the connection registry and transport adapters.

Accounts and target posts become global internal entities with instance-scoped
Mastodon representations. Canonical actor/status URIs are preferred identity
keys. If a supported response omits them, identity falls back to the tuple of
normalized instance origin, entity kind, and instance-local Mastodon ID. A
canonical URI learned later augments the existing entity without changing its
internal ID. Every account is displayed with its fully qualified federated
handle.

The migration history is replaced with one fresh baseline. Local and staging
data are reset rather than converted; no legacy schema compatibility or event
backfill is implemented. Automated implementation stopped after Gate 4. Gate 5
was separately authorized and completed with user-confirmed live results.

## Technical Context

**Runtime**: TypeScript, Node.js 24, Next.js 16 App Router, React 19, one
long-running Worker, PostgreSQL, npm workspaces.

**Dependencies**: Keep Next.js, Drizzle ORM, node-postgres, Masto.js 7.12,
`@atproto-labs/fetch-node` 0.3.5, Vitest, Testing Library, Playwright,
Testcontainers, and Docker Compose. Masto.js remains limited to the configured
Bot channel. The guarded REST/OAuth client serves event-authorized operations
for every organizer origin.

**Persistence**: PostgreSQL owns instance connections, global accounts and
target posts, origin-scoped representations, event credentials, one-time
renewal links, candidate observations, frozen draw material, and durable tasks.
Configured OAuth client secrets remain environment-owned; dynamically
registered client secrets remain encrypted in PostgreSQL.

**Identity**: Prefer normalized canonical actor/status URI. Otherwise use
`mastodon-account:<origin>:<id>` or `mastodon-status:<origin>:<id>`. Bare
numeric IDs are never global identity. URI or representation rebinding fails
closed.

**Display**: Preserve qualified `acct`. Qualify bare `acct` with the WebFinger
domain returned as `domain` by `/api/v2/instance`, never with the Bot host.

**Security**: Arbitrary origins continue through HTTPS/DNS/redirect/response
bounds. The configured Bot origin may use `MASTODON_API_ORIGIN` and trusted
client credentials. Startup rejects configuration when the normalized Bot
origin is present in `MASTODON_BLOCKED_ORIGINS`. A later block prevents new
setup and renewal but does not interrupt freeze using an existing event token.

**Testing**: Test-first Vitest unit and PostgreSQL integration work, followed by
two-origin production-container Playwright/Compose verification. The same
business contract suite is parameterized over organizer origin placement.

## Constitution Check

- **Community self-hosting — PASS**: no hosted control plane or proprietary
  dependency is introduced; configured and dynamic connections are local
  deployment concerns.
- **Transparency and privacy — PASS**: frozen identity material is stable and
  explainable, credentials remain encrypted or environment-owned, and durable
  payloads contain internal IDs only.
- **Automated verification — PASS**: every behavior stage begins with tests and
  ends with a focused gate; live services are excluded from automation.
- **Architecture boundaries — PASS**: web owns browser OAuth, Worker owns Bot
  streaming/publication and durable work, shared Mastodon code owns protocol
  adapters, and PostgreSQL owns transactional identity bindings.
- **Maintainability — PASS**: local/remote business modes and migration
  compatibility are removed, while product, technical, testing, operations,
  and component guidance are updated with the implementation.

No constitution exception is required.

## Architecture and Data Flow

### Instance connection registry

`mastodon_instance_connections` stores one active record per normalized origin
and exposes only an opaque `instanceConnectionId` to business code. A
`configured` connection resolves hoster-provided OAuth client credentials and
trusted transport at composition time; a `dynamic` connection resolves an
encrypted registration and guarded transport. Provisioning kind is not a
business discriminator.

Every creation link, event authorization, renewal link, and authoritative post
representation has a non-null connection. Browser attempts bind purpose, link
or event, nonce digest, connection, organizer, target, and exact required scope
set. The configured application is preflighted and reconciled in place so a
policy-key change cannot strand existing foreign keys.

### Global identity and representations

- `accounts` contains internal identity, optional canonical actor URI, stable
  fallback key, qualified `acct`, URL, and timestamps.
- `account_representations` maps an account to a connection and that
  instance's Mastodon account ID.
- `target_posts` contains internal identity, optional canonical status URI,
  stable fallback key, author, and immutable source snapshots.
- `target_post_representations` maps a target post to a connection and that
  instance's Mastodon status ID.
- Candidate observations and exclusions reference `accountId`; frozen draw
  material uses canonical actor URI or the account fallback key.

Upsert matches canonical URI first and exact connection representation second.
An exact resolved object may attach a representation or later canonical URI.
Conflicting URI/representation bindings are terminal identity failures.

### Unified lifecycle

1. Worker loads a Bot notification through Masto.js, derives the authoritative
   source origin from trusted actor/status data, resolves one connection, and
   stores Bot-observed plus authoritative representations.
2. Web resolves the same connection for creation OAuth, verifies the returned
   account, reads a known target representation directly or adds `read:search`
   only for exact URL resolution when it is absent, revalidates the exact
   target, and atomically confirms the event.
3. Worker schedules authorization health for every qualifying event. Invalid
   credentials create at most one event-bound renewal link.
4. Renewal uses the same connection and identity rules and atomically replaces
   only the event credential while requesting only the base event scopes.
5. Freeze verifies the organizer and authoritative target, then reads
   favorites and organizer blocks through the event client. It stores global
   account identities, applies exclusions by `accountId`, and freezes stable
   canonical-or-fallback material.
6. Completion or freeze failure attempts one bounded token revocation through
   the connection registry and transactionally deletes ciphertext regardless
   of acknowledgement. Bot publications remain on the configured Bot channel.

Cross-instance target resolution prefers canonical status URI, then exact
status URL. A numeric ID alone is valid only on its issuing connection.

## Implementation and Commit Gates

### Gate 0 — Decision-complete design

Rewrite specification, research, data model, contracts, this plan, quickstart,
and tasks around the unified lifecycle. Record the approved fallback identity,
configured/dynamic connection boundary, fresh-baseline migration, blocklist
startup invariant, automated gates, and authorization-bound live gate.

**Gate**: requirements checklist and read-only Speckit analysis find no
unresolved clarification or local/remote business-mode contradiction.

**Commit**: `docs(federation): specify unified organizer instance model`

### Gate 1 — Identity and connection foundation

Add the generic connection registry, global entities and representations,
concurrency-safe upserts, configured/dynamic provisioning, startup blocklist
validation, canonical/fallback identity material, and WebFinger-domain handle
qualification. Transitional projections may keep current consumers compiling.

**Gate**: Mastodon unit tests, PostgreSQL identity integration tests, affected
workspace typechecks, and `npm run db:migrations:check` pass.

**Commit**: `refactor(identity): add unified Mastodon instance representations`

### Gate 2 — Unified ingestion and creation OAuth

Remove organizer classification, `isRemote`, remote-only preparation, and
nullable-registration mode selection. Always resolve a connection, bind the
creation flow to global organizer/target IDs, verify OAuth identity using
canonical URI or exact representation, and revalidate the authoritative target
through the event client.

**Gate**: parameterized Worker and web tests pass for configured-origin and
other-origin organizers, including the same-instance callback regression,
wrong account, URI fallback, target mismatch, callback swapping/replay, expiry,
denial, scope, and origin-policy failures. Run `npm run precommit`.

**Commit**: `refactor(organizers): unify creation and OAuth across instances`

### Gate 3 — Unified event lifecycle and fresh baseline

Make event authorization, health scheduling, renewal, freeze, candidate
collection, block exclusion, revocation, and credential deletion connection-
bound and mode-free. Remove transitional fields and adapters. Replace migrations
`0000`–`0003` plus Drizzle metadata with one generated baseline; do not add a
conversion or backfill.

**Gate**: full unit and PostgreSQL integration suites, `npm run precommit`, and
migration verification pass. Tests cover health timing/idempotency, renewal
races, freeze validation, candidates/blocks, fallback material, revocation,
and deletion for both origin placements.

**Commit**: `refactor(lifecycle): unify authorization renewal and giveaway execution`

### Gate 4 — System proof and authoritative documentation

Decouple fake `organizerOrigin` from behavior; remove remote-prefixed scenario
classification. Run the same product assertions on both origin placements and
retain two-origin journeys only as federation/transport proof. Update product,
technical, testing, operations, validation, README, and affected AGENTS guides.
README describes implemented behavior but leaves live validation unchecked.

**Gate**: `npm run test:all`, both Compose configuration validations, a static
search for removed business discriminators, and secret-free artifact review
pass.

**Commit**: `test(federation): prove unified organizer lifecycle`

### Gate 5 — Separately authorized staging evidence (complete)

The user separately authorized the staging deployment. The exact staging target
was verified, matched web/Worker images were deployed, and controlled checks
covered an organizer on the Bot origin, an organizer on another origin,
renewal through freeze, qualified handles, publication, and credential cleanup.
Only revision, version, timestamps, pass/fail, and stable content-free codes
were recorded.

The user confirmed live success on 2026-07-23. Validation evidence and roadmap
status were updated in the Gate 5 documentation checkpoint.

**Commit**: `docs(release): record unified organizer staging validation`

## Project Areas

- `packages/db`: schema, fresh migration, connection/entity representation
  repositories, event lifecycle transactions, read models, integration tests.
- `packages/mastodon`: identity normalization, origin policy, guarded event
  client, configured connection composition, protocol unit tests.
- `apps/web`: connection-bound OAuth attempt/callback, confirmation,
  revalidation, renewal, localized result mapping.
- `apps/worker`: notification ingestion, health/renewal scheduling, freeze,
  candidate/block reads, revocation/cleanup, Bot publications.
- `tests`: origin/behavior-independent fakes, parameterized system setup,
  two-origin E2E and leak assertions.
- `doc`, `README.md`, and component `AGENTS.md`: current product, architecture,
  verification, operations, and ownership authority.

## Final Acceptance

- No business module classifies organizers as local or remote, compares an
  organizer origin to the Bot origin, or treats a null registration as mode.
- Every event and authorization path has a non-null instance connection.
- Accounts and target posts accept multiple origin-scoped representations and
  refuse conflicting rebinding.
- Canonical URI is preferred but the approved origin-scoped ID fallback works
  and can later gain a URI without internal identity change.
- All displayed accounts are fully qualified.
- Configured and dynamic connection providers pass the same business contract
  tests.
- One fresh migration baseline represents the final schema; local/staging data
  is reset instead of migrated.
- Automated implementation ended at Gate 4; separately authorized Gate 5
  staging evidence passed. No production deployment or release is included.
