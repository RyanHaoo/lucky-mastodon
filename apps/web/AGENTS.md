# Web Application Guide

This guide applies to `apps/web`. Read the repository-level [agent guide](../../AGENTS.md) first.

## Responsibility

The web application owns browser-facing behavior: the Next.js App Router,
pages, layouts, components, public assets, web request handlers, and web-specific
internationalization integration. It provides localized organizer
authorization and confirmation, automatic timezone selection, synchronous
organizer-requested model assistance, and the read-only public giveaway
timeline.

## Local Map

| Path | Purpose |
| --- | --- |
| `app/` | App Router pages, layouts, metadata, and route handlers |
| `components/` | Web-only React and shadcn/ui components |
| `i18n/` | `next-intl` routing, navigation, and request configuration |
| `lib/` | Web runtime composition, model adapter/prompt, and timezone semantics |
| `scripts/` | Explicit web-owned operational tools such as configured-model evaluation |
| `public/` | Static web assets |
| `next.config.ts` | Next.js build and workspace transpilation configuration |

## Implementation Rules

- Use the App Router. Prefer Server Components; add `"use client"` only where browser state, effects, or event handlers require it.
- Keep persistent processing, streaming connections, recovery loops, and scheduled work out of the web process.
- Use Server Actions for form mutations when appropriate. Use Route Handlers for stable HTTP interfaces such as OAuth callbacks, webhooks, and health checks.
- Build on the existing shadcn/ui components and Lucide icons instead of recreating foundational controls or iconography.
- Treat `@/*` as a web-local alias. Import shared behavior through declared workspace package exports.
- Keep `next-intl` routing, navigation, request setup, and module augmentation here. Read catalogs and locale definitions from `@lucky-mastodon/i18n`.
- Keep `GET /api/health/live` cheap and side-effect free. It reports process liveness only and must not query PostgreSQL or external services.
- Keep public giveaway reads independent from OAuth configuration. Public
  timelines use the database-only read runtime and must redact incomplete
  candidate data and internal failure codes.
- Treat `MASTODON_ORIGIN` as the canonical browser-facing instance origin.
  `MASTODON_API_ORIGIN` is an optional server-side transport override for
  the configured connection in isolated tests or compatible proxy topologies;
  it must never route other instance connections or affect public links or OAuth
  authorization destinations.
- Resolve OAuth destinations only through the persisted opaque instance
  connection. Creation and renewal attempts bind purpose, link or event,
  connection, organizer and target internal IDs, browser nonce, state, and PKCE
  verifier; they also bind the exact scope set selected at start. Never accept
  an origin or scopes from the form or infer a mode from the Bot's origin.
- Use the base event scopes for renewal and for creation when the bound target
  representation is known. Add `read:search` only when creation must resolve an
  exact target URL because that representation is absent. Prefer direct
  connection-scoped status reads and validate the returned canonical identity.
- Match the returned organizer by canonical actor URI when available, otherwise
  by the exact account representation on the bound connection. Exact target
  revalidation follows the same canonical-first, representation-second rule.
- Renewal callbacks replace one active event authorization atomically and do
  not create a web session. Revoke any newly issued token after a binding,
  scope, replay, block, or replacement failure.
- Treat stored Mastodon status content as untrusted HTML. Sanitize it on the
  server before converting it to React elements.
- Eligibility uses one or more checkboxes from favorite, boost, and direct
  reply. Parse repeated form values as a canonical non-empty rule array; reject
  missing, empty, duplicated, unknown, malformed, or unavailable selections
  before persistence. Assistance may fill an untouched group only from explicit,
  canonical model rules; any organizer checkbox change owns the entire group.
- Public and organizer-facing summaries always render the canonical selection
  as an explicit localized inclusive OR, including single-rule events.
- Keep model configuration and transport server-only. `LLM_API_TOKEN`, endpoint,
  model identifier, raw provider failures, prompts, and completions must never
  enter Client Component props, browser bundles, health output, or logs.
- The assistance Server Action loads the stored target-post content warning and
  visible-body snapshots. Never accept model source text from the browser or
  send media, authorization, session, link, account, or interaction data to the
  model. Send the immutable publication datetime plus selected timezone and its
  organizer-lock state only as separate trusted calculation context.
- Treat model output as untrusted. Reuse the production closed schema and
  semantic filter, return only stable codes and allowlisted proposals, and keep
  prompts, completions, drafts, field provenance, and provider errors transient.
- Keep form revisions and provenance in the confirmation Client Component.
  Organizer edits win over AI proposals; timezone/deadline dependencies merge
  atomically; the eligibility group merges only while untouched; timed-out,
  superseded, or post-confirmation responses are ignored; assistance must never
  submit the form. Do not render field-level AI provenance markers.
- Confirmation correctness belongs to the repository transaction, not button
  state. After validating the protected token and matching organizer session,
  a used link may return its stored event without a pending OAuth grant; it must
  not create a second authorization, event, or durable task.
- Keep the Lucky Mastodon creation page available when an organizer instance is
  unreachable. Recoverable authorization or confirmation failures retain only
  allowlisted raw form values and present localized retry or reauthorization
  guidance; never expose provider responses, origins, tokens, or internal
  recovery state. A committed event returned after response loss must resolve
  to the existing event instead of creating another.
- Use the shared web timezone helper for catalog membership, offset-first
  labels, browser fallback, strict calendar parsing, DST gap/overlap rejection,
  and the five-minute deadline boundary. Do not parse civil time independently
  in components or actions.

## Commands

Run from the repository root:

```powershell
npm run dev
npm run typecheck --workspace @lucky-mastodon/web
npm run build --workspace @lucky-mastodon/web
npm run evaluate:model --workspace @lucky-mastodon/web
npm test
npm run test:system
```

Web unit and component tests are colocated with their subjects. Complete pages,
App Router behavior, and accessibility scans run through the repository-level
Playwright system workflow. The model evaluator imports the production
prompt/schema/adapter and consumes only the ten project-owned synthetic cases;
it is an explicit live-service check, not part of ordinary tests or CI. Manual
visual checks use the integrated browser against the local production flow and
must not be replaced with a one-off Playwright script.
