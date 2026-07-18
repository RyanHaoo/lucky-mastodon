# Shared Packages Guide

This guide applies to `packages/*`. Read the repository-level [agent guide](../AGENTS.md) first. The more specific [i18n guide](i18n/AGENTS.md) also applies inside `packages/i18n`.

## Package Boundaries

| Package | Owns | Must not own |
| --- | --- | --- |
| `domain` | Framework-neutral entities, value objects, policies, state transitions, contracts, and stable result or error codes | HTTP, React, Next.js, Express, PostgreSQL access, Mastodon transport, or translated copy |
| `db` | PostgreSQL schema and migrations, repositories, persistence mappings, leases, locks, and durable task storage | UI, HTTP routes, Mastodon streaming, or product policy that can remain persistence-neutral |
| `i18n` | Framework-neutral locale definitions, catalog access, and shared message types | `next-intl`, React, Next.js routing, or application rendering |
| `mastodon` | Genuinely shared Mastodon contracts, normalization, REST adapter behavior, and external error classification | Worker streaming lifecycle, recovery loops, web OAuth/session behavior, or domain policy |

## Package Rules

- Packages may depend on other packages only through declared exports and declared dependencies. Keep the dependency graph explicit and acyclic.
- Never import from `apps/*`. Application-specific orchestration stays in its owning app.
- Keep code used by only one application in that application until a real shared contract emerges.
- Do not create a generic `shared`, `common`, or `utils` package. Place code according to responsibility.
- Export TypeScript source through each package manifest. Shared packages are consumed as source and do not produce independent release artifacts.
- Prevent Mastodon transport types and database record shapes from leaking into the domain model; translate them at package or application boundaries.
- Public database read models may expose application-neutral view contracts,
  but they must project only persisted public data and enforce redaction before
  app rendering.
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
