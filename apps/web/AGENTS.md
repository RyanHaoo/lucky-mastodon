# Web Application Guide

This guide applies to `apps/web`. Read the repository-level [agent guide](../../AGENTS.md) first.

## Responsibility

The web application owns browser-facing behavior: the Next.js App Router, pages, layouts, components, public assets, web request handlers, and web-specific internationalization integration. It provides localized organizer authorization and confirmation plus the read-only public giveaway timeline.

## Local Map

| Path | Purpose |
| --- | --- |
| `app/` | App Router pages, layouts, metadata, and route handlers |
| `components/` | Web-only React and shadcn/ui components |
| `i18n/` | `next-intl` routing, navigation, and request configuration |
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
  isolated tests or compatible proxy topologies and must never affect public
  links or OAuth authorization destinations.
- Treat stored Mastodon status content as untrusted HTML. Sanitize it on the
  server before converting it to React elements.
- Keep deferred giveaway controls absent from the confirmation form. The server
  action must reject unknown fields and any eligibility rule other than the
  implemented favorite-only rule before persistence.

## Commands

Run from the repository root:

```powershell
npm run dev
npm run typecheck --workspace @lucky-mastodon/web
npm run build --workspace @lucky-mastodon/web
npm test
npm run test:system
```

Web unit and component tests are colocated with their subjects. Complete pages,
App Router behavior, and accessibility scans run through the repository-level
Playwright system workflow.
