# Lucky Mastodon

A Next.js App Router starter configured with TypeScript, Biome, shadcn/ui, lucide-react, and Spec Kit.

## Getting Started

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`.

## Docker Compose

The baseline self-hosted scaffold runs the Next.js application, one standalone
Worker process, and PostgreSQL in separate containers. The web and Worker
containers use the same application image.

Create the local environment file before starting the stack:

```powershell
Copy-Item .env.example .env
```

The example PostgreSQL password is only suitable for a local smoke test. Change
it before deployment. For this scaffold, use a URL-safe password because Compose
uses the value to construct `DATABASE_URL` for the application containers.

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
test credentials. It builds the shared application image, waits for all three
services to become healthy, verifies both liveness endpoints and the localized
page, and removes its containers, network, volume, and tagged image afterward.

## Quality Checks

```powershell
npm run precommit
```

The pre-commit hook automatically formats the code, applies safe Biome fixes, and runs TypeScript checks.
