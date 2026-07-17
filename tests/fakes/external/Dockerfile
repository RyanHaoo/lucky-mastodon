# syntax=docker/dockerfile:1

FROM node:24-alpine3.23 AS external-fake-dependencies

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/domain/package.json ./packages/domain/package.json
COPY packages/i18n/package.json ./packages/i18n/package.json
COPY packages/mastodon/package.json ./packages/mastodon/package.json
COPY tests/fakes/external/package.json ./tests/fakes/external/package.json
RUN --mount=type=cache,id=lucky-mastodon-npm,target=/root/.npm,sharing=locked \
  npm ci --no-audit --ignore-scripts \
  --workspace @lucky-mastodon/external-fakes \
  --include-workspace-root=false

FROM external-fake-dependencies AS external-fake-builder

COPY tsconfig.base.json ./tsconfig.base.json
COPY tests/fakes/external/tsconfig.json ./tests/fakes/external/tsconfig.json
COPY tests/fakes/external/tsup.config.ts ./tests/fakes/external/tsup.config.ts
COPY tests/fakes/external/src ./tests/fakes/external/src

RUN npm run build --workspace @lucky-mastodon/external-fakes

FROM node:24-alpine3.23 AS external-fake-runtime

WORKDIR /app

ENV NODE_ENV=production
ENV EXTERNAL_FAKE_PORT=4000

COPY --from=external-fake-builder --chown=node:node \
  /app/tests/fakes/external/dist/main.cjs /app/main.cjs

USER node

EXPOSE 4000

CMD ["node", "main.cjs"]
