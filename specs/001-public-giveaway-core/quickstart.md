# Quickstart: Public Giveaway Core Path

This guide is for automated validation of the implemented feature. Deployment
and live-service exercises use the repository's separate operations workflow;
they are not part of this feature's deterministic test contract.

## Prerequisites

- Node.js 24.
- Docker available for PostgreSQL integration and Compose system tests.
- Chromium installed through the project Playwright command when running system
  tests locally.

## Install

```powershell
npm install
npm run test:browser:install
```

## Environment Contract

Production adapters use `MASTODON_ORIGIN`, `MASTODON_CLIENT_ID`,
`MASTODON_CLIENT_SECRET`, and `MASTODON_BOT_ACCESS_TOKEN`. `MASTODON_ORIGIN`
remains the canonical public instance origin; optional `MASTODON_API_ORIGIN`
changes only server-side API and stream transport. `APP_ORIGIN` is the
externally reachable web origin used in Bot links. `CREDENTIAL_ENCRYPTION_KEY`
is a base64-encoded 32-byte key used only by server-side credential storage.
Production randomness uses the complete Quicknet endpoint, chain hash, and
public key pinned in Worker code rather than runtime environment configuration.

The isolated Compose tests override Mastodon transport and use an explicit
Worker command argument to select the deterministic randomness fake. Tracked
test defaults contain no reusable credentials, and automated tests never read a
developer `.env` file.

## Static Validation

```powershell
npm run test:static
```

Expected outcome:

- Formatting and lint checks pass.
- TypeScript checks pass across workspaces.
- Web and Worker builds pass.
- Migration history checks pass.
- Compose configuration validates.

## Unit and Component Validation

```powershell
npm test
```

Expected coverage:

- Domain state transitions, validation, candidate eligibility, duplicate
  handling, snapshot digest inputs, deterministic winner selection, and
  no-redraw behavior.
- Web form validation and accessible pending/error/success states.
- Worker task handler decisions with injected fakes.
- Worker Bot feedback message selection through localization keys.

## PostgreSQL Integration Validation

```powershell
npm run test:integration
```

Expected coverage:

- Product migrations apply from an empty database.
- Unique target-post/event constraints enforce one event per target post.
- Creation-link token digests, expiration, and used-state constraints work.
- Durable task claim, lease, retry, and idempotency behavior uses PostgreSQL
  semantics.
- Candidate snapshot, candidate rows, randomness records, and result rows are
  persisted consistently.

## Compose System E2E Validation

```powershell
npm run test:system
```

Expected coverage:

- The isolated Compose harness builds production web, Worker, and external-fake
  images.
- The fake Mastodon service emits a supported public mention.
- The Worker persists the mention and publishes one direct organizer-only
  creation-link reply through the fake.
- Playwright opens the creation link, completes same-instance authorization,
  manually submits deadline, timezone, winner count, and favorite-only rule.
- The Worker publishes the event notification, freezes favorites after the
  controlled deadline, applies organizer block exclusions, locks/fetches fake
  drand-compatible public randomness for a greater-than-winner candidate case,
  determines winners, and publishes the result notification.
- The public details page shows no live candidates before freeze and shows full
  reproducibility material after drawing, including candidates in draw order
  and the application-version draw rule label.
- The public details page uses the lifecycle timeline defined in `spec.md`:
  disclosures are expanded by default and independently foldable, incomplete
  states expose exactly one final current stage, candidates appear only in the
  frozen stage, randomness and winners only in the result stage, and the
  published stage links to the result toot.
- The page has no duplicative verification footer. The PNG beside this spec is
  visual reference only; validation follows the written specification as the
  sole authority.
- The system flow uses isolated host ports, disposable generated state, and
  local fakes. Its helper advances only the event deadline and close-task
  schedule; the production Worker performs freeze, draw, and publication.

## Full Local Gate

```powershell
npm run test:all
```

Expected outcome:

- Static checks, coverage-producing Vitest projects, and the Compose system
  workflow all pass.

## References

- Data model: [data-model.md](data-model.md)
- Web contracts: [contracts/web.md](contracts/web.md)
- Worker task contracts: [contracts/worker-tasks.md](contracts/worker-tasks.md)
- External service contracts: [contracts/external-services.md](contracts/external-services.md)
