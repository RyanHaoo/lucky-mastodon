# Shared Packages Guide

This guide applies to `packages/*`. Read the repository-level [agent guide](../AGENTS.md) first. The more specific [i18n guide](i18n/AGENTS.md) also applies inside `packages/i18n`.

## Package Boundaries

| Package | Owns | Must not own |
| --- | --- | --- |
| `domain` | Framework-neutral entities, value objects, policies, state transitions, contracts, and stable result or error codes | HTTP, React, Next.js, Express, PostgreSQL access, Mastodon transport, provider/model output, prompts, or translated copy |
| `db` | PostgreSQL schema and migrations, repositories, persistence mappings, source snapshots, atomic per-link counters, confirmation transactions, locks, pg-boss job publication, and durable recovery state | UI, HTTP routes, Mastodon streaming, model transport, transient drafts/provenance, or product policy that can remain persistence-neutral |
| `i18n` | Framework-neutral locale definitions, catalog access, shared message types, and licensed CLDR-derived timezone label resources | `next-intl`, React, Next.js routing, application rendering, timezone offset calculation, or civil-time validation |
| `mastodon` | Genuinely shared Mastodon contracts, canonical actor/status normalization, guarded origin policy and transport, instance OAuth/API adapters, REST adapter behavior, and external error classification | Worker streaming lifecycle, recovery loops, web OAuth/session behavior, model prompts/transport, or domain policy |

## Package Rules

- Packages may depend on other packages only through declared exports and declared dependencies. Keep the dependency graph explicit and acyclic.
- Never import from `apps/*`. Application-specific orchestration stays in its owning app.
- Keep code used by only one application in that application until a real shared contract emerges.
- Do not create a generic `shared`, `common`, or `utils` package. Place code according to responsibility.
- Export TypeScript source through each package manifest. Shared packages are consumed as source and do not produce independent release artifacts.
- Prevent Mastodon transport types and database record shapes from leaking into the domain model; translate them at package or application boundaries.
- Keep dynamically discovered instance safety fail-closed: HTTPS default-port origins only,
  connect-time DNS validation, no private/special addresses, same-origin bounded
  redirects, endpoint-specific response limits, exact actor/status equality,
  and content-free stable errors.
- Database identity separates global accounts and target posts from
  connection-scoped Mastodon numeric-ID representations. Resolve canonical URIs
  first and exact `(connection, Mastodon ID)` representations second; reject
  rebinding collisions. Each normalized origin has one active connection.
  Configured client secrets remain environment-owned, dynamic client secrets
  are encrypted, and every event authorization and renewal link has a non-null
  connection binding. Cleanup always removes event credential ciphertext.
- Shared Mastodon OAuth adapters accept only the base event scope set or that
  set plus `read:search`. Business attempts bind the selected set: direct status
  reads and renewal use base scopes, while exact URL search is permitted only
  when no bound status representation exists.
- Domain eligibility is a canonical non-empty array over favorite, boost, and
  reply with inclusive-OR semantics and one candidacy per identity. Database
  records persist source-neutral observations, source-tagged progress, the
  event-bound Bot identity, and an explicit legacy-favorite policy only where
  compatibility requires it.
- Shared Mastodon reply adapters enforce the 30-second and 64 MiB guards and
  return content-free reply projections. No package contract or persistence
  shape may carry reply bodies or durable per-source evidence after union.
- Public database read models may expose application-neutral view contracts,
  but they must project only persisted public data and enforce redaction before
  app rendering.
- Keep creation-link attempt reservation and confirmation recovery atomic in
  `packages/db`. Reservation is a conditional update against a valid unused
  link; confirmation locks used or unused links and returns the associated
  event on recovery without replacing credentials or inserting duplicate tasks.
- Publish pg-boss jobs in the same PostgreSQL transaction as the business state
  that makes them necessary. Payloads contain stable identifiers only. Queue
  schema migration is an application-migration responsibility; shared runtime
  repositories must not create or upgrade pg-boss schemas or reintroduce the
  legacy durable-task executor.
- Persist instance recovery by opaque connection and operation family.
  Candidate-page checkpoints, publication uncertainty, and terminal stable
  codes belong in PostgreSQL; raw provider errors and protected content do not.
- Persist only the permitted target-post source snapshots and durable attempt
  count. Model prompts, completions, draft values, field provenance, browser
  timezone state, timeout state, and raw provider errors must not enter package
  contracts or database records.
- `packages/mastodon` may expose normalized content warning, visible body, and
  publication instant because Worker and web persistence consume that shared
  status boundary. It must not interpret giveaway prose or depend on any model
  SDK.
- CLDR-derived exemplar-city data belongs to `packages/i18n` with its pinned
  source/version, deterministic fallback, extraction procedure, Unicode-3.0
  attribution, and third-party notice maintained together. Offset calculation,
  zone enumeration, search ordering, and strict deadline resolution remain
  web-owned runtime behavior.
- Add package dependencies to the package that imports them, not to an unrelated workspace.

Run an individual package check from the repository root, for example:

```powershell
npm run typecheck --workspace @lucky-mastodon/domain
npm test
npm run test:integration
```

Unit tests remain colocated with source and are typechecked by the owning
workspace's standard `tsconfig.json`. PostgreSQL integration tests stay in the
database package test directory and use its Node-specific standard config.
Protocol fakes stay under repository test tooling. Shared adapter behavior is
covered with package-level tests, while the complete REST/WebSocket interaction
with real application consumers is covered by the Compose system flow.
