# syntax=docker/dockerfile:1

FROM node:24-alpine3.23 AS base

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS dependencies

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/domain/package.json ./packages/domain/package.json
COPY packages/i18n/package.json ./packages/i18n/package.json
COPY packages/mastodon/package.json ./packages/mastodon/package.json
COPY tests/fakes/external/package.json ./tests/fakes/external/package.json
RUN --mount=type=cache,id=lucky-mastodon-npm,target=/root/.npm,sharing=locked \
  HUSKY=0 npm ci --no-audit

FROM dependencies AS source

COPY . .

FROM source AS web-builder

RUN --mount=type=cache,id=lucky-mastodon-next,target=/app/apps/web/.next/cache \
  npm run build --workspace @lucky-mastodon/web

FROM source AS worker-builder

RUN npm run build --workspace @lucky-mastodon/worker

FROM base AS runtime

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 --ingroup nodejs lucky

FROM runtime AS web-runner

ARG APP_VERSION=local
ARG SOURCE_REVISION=local

LABEL org.opencontainers.image.title="Lucky Mastodon Web" \
  org.opencontainers.image.version="${APP_VERSION}" \
  org.opencontainers.image.revision="${SOURCE_REVISION}"

ENV HOSTNAME=0.0.0.0
ENV PORT=3000

COPY --from=web-builder --chown=lucky:nodejs /app/apps/web/.next/standalone /app
COPY --from=web-builder --chown=lucky:nodejs /app/apps/web/.next/static /app/apps/web/.next/static
COPY --from=web-builder --chown=lucky:nodejs /app/apps/web/public /app/apps/web/public

WORKDIR /app/apps/web

USER lucky

EXPOSE 3000

CMD ["node", "server.js"]

FROM runtime AS worker-runner

ARG APP_VERSION=local
ARG SOURCE_REVISION=local

LABEL org.opencontainers.image.title="Lucky Mastodon Worker" \
  org.opencontainers.image.version="${APP_VERSION}" \
  org.opencontainers.image.revision="${SOURCE_REVISION}"

ENV WORKER_HEALTH_PORT=3001
ENV DATABASE_MIGRATIONS_PATH=/app/migrations

COPY --from=worker-builder --chown=lucky:nodejs /app/apps/worker/dist/index.cjs /app/index.cjs
COPY --from=worker-builder --chown=lucky:nodejs /app/apps/worker/dist/migrate.cjs /app/migrate.cjs
COPY --from=worker-builder --chown=lucky:nodejs /app/packages/db/drizzle /app/migrations

USER lucky

EXPOSE 3001

CMD ["node", "index.cjs"]
