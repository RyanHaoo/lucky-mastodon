# Docker Compose Operations

This guide covers the local and self-hosted Compose scaffold. See the repository [agent guide](../../AGENTS.md) for architecture and development ownership.

> [!IMPORTANT]
> The stack is an infrastructure scaffold. It does not yet implement giveaway creation, Mastodon integration, database schema, task processing, or product readiness checks.

## Prerequisites

Install Docker Engine or Docker Desktop with Docker Compose v2.

## Configure the Environment

Create the local environment file from the tracked example:

```powershell
Copy-Item .env.example .env
```

Review the values before starting the stack:

- `WEB_PORT` selects the host port for the web application.
- `IMAGE_PREFIX`, `APP_VERSION`, and `SOURCE_REVISION` identify both application images from the same release.
- `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` configure PostgreSQL.
- Compose constructs the matching `DATABASE_URL` and supplies it to both application containers.

Use a strong deployment password. If it contains URL-reserved characters, percent-encode it in `DATABASE_URL`.

## Start and Inspect

Build the two application images and start the stack:

```powershell
docker compose up --build --detach
docker compose ps
```

Wait until `web`, `worker`, and `postgres` all report `healthy`.

The web service publishes the configured `WEB_PORT`. With the example settings, inspect the page and liveness interface at:

- `http://localhost:3000/`
- `http://localhost:3000/api/health/live`

The Worker health port is intentionally not published. Inspect it from inside the container:

```powershell
docker compose exec worker node -e "fetch('http://127.0.0.1:3001/health/live').then(async response => { console.log(response.status, await response.text()); process.exit(response.ok ? 0 : 1); })"
```

These application checks represent process liveness only. PostgreSQL uses `pg_isready`; no application readiness or dependency-state contract exists yet.

## Logs and Shutdown

Follow service logs:

```powershell
docker compose logs --follow web worker postgres
```

Stop containers while preserving PostgreSQL data:

```powershell
docker compose down
```

The named PostgreSQL volume survives ordinary shutdown. `docker compose down --volumes` deletes it and is destructive.

## Automated Smoke Test

Run the isolated end-to-end scaffold check from the repository root:

```powershell
npm run test:compose
```

The script builds uniquely tagged web and Worker images, starts an isolated project, waits for health, probes the interfaces, verifies image metadata and port isolation, checks Worker restart behavior, and removes its containers, network, volume, and test images even after failure.

## Image and Release Coupling

Compose builds separate web and Worker images because their runtime artifacts differ. Both image names derive from one `IMAGE_PREFIX`, and both receive the same `APP_VERSION` and `SOURCE_REVISION`. Treat them as inseparable artifacts of one application release and upgrade them together.

## Deployment Boundaries

- PostgreSQL and the Worker health port remain internal to the Compose network.
- Terminate TLS in an external reverse proxy or ingress before exposing the web application.
- The Worker currently performs no domain or Mastodon work.
- Database migrations, backups, restore testing, production upgrades, and disaster recovery procedures are not defined by this scaffold.
- Readiness tied to PostgreSQL, singleton ownership, Mastodon streaming, recovery, and task leases must be designed with the corresponding product logic.
