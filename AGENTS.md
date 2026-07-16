# Lucky Mastodon Development Guide

## Technology Stack

- Next.js 16, App Router, TypeScript, and Tailwind CSS 4.
- `next-intl` provides locale-aware routing, message catalogs, and formatting.
- Biome manages code quality; UI components use shadcn/ui and icons use lucide-react.
- Spec Kit is initialized, with PowerShell workflows in `.specify/`.
- Docker Compose is the self-hosting baseline. Each deployment supports exactly one Bot and consists of the Next.js web application, exactly one separate Worker process, and PostgreSQL.

## Common Commands

```powershell
npm run dev
npm run dev:worker
npm run format
npm run lint
npm run line-endings:fix
npm run workspace:check
npm run typecheck
npm run precommit
```

The Git pre-commit hook normalizes line endings, runs formatting, applies safe Biome lint fixes, and performs TypeScript checks in sequence. Do not run or address `npm audit`.

## Line Endings

- Use UTF-8 and LF for source code, documentation, and configuration files.
- Preserve CRLF only for Windows command scripts (`.bat` and `.cmd`).
- `.gitattributes` is the canonical Git policy, and `.editorconfig` keeps compatible editors aligned with it.
- `npm run line-endings:fix` normalizes tracked working-tree files according to `.gitattributes`; the pre-commit hook runs it automatically.
- Treat binary files as binary and add explicit `.gitattributes` entries when introducing binary formats not already covered.

## Development Conventions

- Use the App Router; place pages and layouts in `apps/web/app/`.
- Keep app-specific code in `apps/web` or `apps/worker`. Shared packages must not import from apps, and code used by only one app must remain in that app.
- Treat all workspaces as private parts of one versioned application. Do not publish, version, or deploy a workspace independently.
- Prefer shadcn/ui components and Lucide icons instead of recreating foundational UI components.
- Write all source code, comments, documentation, configuration guidance, and developer-facing text in English.
- When external documentation is needed, check local skills first, use Context7 if local guidance is unavailable, and search the web only if neither source is sufficient. Record any Context7 library ID used for a common library in this file. No Context7 library IDs are currently recorded.

## Internationalization

- Use the `next-intl` App Router integration. Next-specific routing and request configuration live in `apps/web/i18n/`, central locale configuration and catalogs live in `packages/i18n/`, and `apps/web/proxy.ts` applies locale routing to application pages while excluding APIs and static assets.
- The current default locale is `zh-CN`, configured centrally in `packages/i18n/src/index.ts`. Treat the locale list as extensible configuration; do not embed single-locale assumptions in components, services, domain behavior, or persistence models.
- Resolve all user-visible frontend copy, localized metadata, validation feedback, statuses, failure explanations, and Bot messages through locale resources. Keep message keys and source-code identifiers in English.
- Use `getTranslations` in Server Components and server-side code, `useTranslations` in Client Components, and the wrappers from `apps/web/i18n/navigation.ts` for internal navigation.
- Keep localized routes under `apps/web/app/[locale]/`. Validate locale parameters with the shared routing configuration and call `setRequestLocale` before translation APIs in statically rendered pages and layouts.
