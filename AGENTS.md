# Lucky Mastodon Development Guide

## Technology Stack

- Next.js 16, App Router, TypeScript, and Tailwind CSS 4.
- Biome manages code quality; UI components use shadcn/ui and icons use lucide-react.
- Spec Kit is initialized, with PowerShell workflows in `.specify/`.
- Docker Compose is the self-hosting baseline. Each deployment supports exactly one Bot and consists of the Next.js web application, exactly one separate Worker process, and PostgreSQL.

## Common Commands

```powershell
npm run dev
npm run format
npm run lint
npm run typecheck
npm run precommit
```

The Git pre-commit hook runs formatting, safe Biome lint fixes, and TypeScript checks in sequence. Do not run or address `npm audit`.

## Development Conventions

- Use the App Router; place pages and layouts in `app/`.
- Prefer shadcn/ui components and Lucide icons instead of recreating foundational UI components.
- Write all source code, comments, documentation, configuration guidance, and developer-facing text in English.
- When external documentation is needed, check local skills first, use Context7 if local guidance is unavailable, and search the web only if neither source is sufficient. Record any Context7 library ID used for a common library in this file. No Context7 library IDs are currently recorded.
