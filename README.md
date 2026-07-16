# Lucky Mastodon

A private npm-workspaces application containing a Next.js App Router web app, a
standalone Node.js Worker, and shared domain, database, localization, and
Mastodon package boundaries.

## Getting Started

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`.

Run the no-op Worker scaffold separately when working on Worker behavior:

```powershell
npm run dev:worker
```

## Workspace Structure

- `apps/web` contains the Next.js application and all browser-facing behavior.
- `apps/worker` contains the long-running Worker process and its health server.
- `packages/i18n` owns central locale configuration and catalogs split by locale
  and consumer.
- `packages/domain`, `packages/db`, and `packages/mastodon` establish shared
  boundaries without implementing application logic yet.

All workspaces are private, use one lockfile and application version, and are
released together. Run `npm run workspace:check` to validate those invariants.

## Docker Compose

The baseline self-hosted scaffold runs the Next.js application, one standalone
Worker process, and PostgreSQL in separate containers. Web and Worker use
purpose-built images produced from the same source revision and application
version; they are not independently versioned or deployed.

Create the local environment file before starting the stack:

```powershell
Copy-Item .env.example .env
```

The example PostgreSQL password is only suitable for a local smoke test. Change
it before deployment. For this scaffold, use a URL-safe password because Compose
uses the value to construct `DATABASE_URL` for the application containers.
`IMAGE_PREFIX` selects the common image repository prefix, while `APP_VERSION`
and `SOURCE_REVISION` are applied to both application images.

Build and start the services:

```powershell
docker compose up --build --detach
docker compose ps
```

After startup, `web`, `worker`, and `postgres` should all report `healthy`. Open
`http://localhost:3000`, or inspect the liveness endpoints directly:

```powershell
Invoke-RestMethod http://localhost:3000/api/health/live
docker compose exec worker node -e "fetch('http://127.0.0.1:3001/health/live').then(async response => console.log(response.status, await response.text()))"
```

The Worker health port is available only inside the Compose network. PostgreSQL
is also not published to the host.

Inspect logs or stop the stack without deleting database data:

```powershell
docker compose logs --follow web worker postgres
docker compose down
```

The named PostgreSQL volume survives `docker compose down`. Running
`docker compose down --volumes` deletes that data and should be treated as a
destructive operation.

The current Worker is a no-op scaffold. Its health endpoint reports process
liveness only; database, Mastodon streaming, recovery, task execution, and
readiness behavior are not implemented. Production deployments must terminate
TLS in a reverse proxy in front of `web`.

Run the isolated Compose smoke test with:

```powershell
npm run test:compose
```

The test uses a unique Compose project, an ephemeral host port, and dedicated
test credentials. It builds both application images, verifies their matching
version and revision metadata, waits for all three services to become healthy,
checks both liveness endpoints and the localized page, exercises graceful Worker
restart, and removes its containers, network, volume, and tagged images.

## Quality Checks

```powershell
npm run workspace:check
npm run typecheck
npm run build
npm run precommit
```

The pre-commit hook automatically formats the code, applies safe Biome fixes, and runs TypeScript checks.
