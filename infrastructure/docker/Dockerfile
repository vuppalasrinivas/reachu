# syntax=docker/dockerfile:1
# One multi-stage Dockerfile for the monorepo. Build a specific app with --target api|worker|web.

FROM node:26-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/whatsapp/package.json packages/whatsapp/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

FROM deps AS build
# Baked into the Next.js rewrite table at build time.
ARG API_INTERNAL_URL=http://api:4000
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
# `prisma generate` loads prisma.config.ts, which requires DATABASE_URL even though it never
# connects. The placeholder is scoped to this RUN and is not baked into any image.
RUN export DATABASE_URL=postgresql://build:build@localhost:5432/build \
 && npm run build -w @wa/shared \
 && npm run build -w @wa/db \
 && npm run build -w @wa/whatsapp \
 && npm run build -w @wa/api \
 && npm run build -w @wa/worker \
 && npm run build -w @wa/web

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/packages/shared packages/shared
# Prisma client, schema, migrations and the compiled seed (used by the migrate service).
COPY --from=build /app/packages/db packages/db
COPY --from=build /app/packages/whatsapp packages/whatsapp
USER node

FROM runtime AS api
COPY --from=build --chown=node /app/apps/api apps/api
WORKDIR /app/apps/api
EXPOSE 4000
CMD ["node", "dist/src/main.js"]

FROM runtime AS worker
COPY --from=build --chown=node /app/apps/worker apps/worker
WORKDIR /app/apps/worker
CMD ["node", "dist/main.js"]

FROM runtime AS web
COPY --from=build --chown=node /app/apps/web apps/web
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["npx", "next", "start", "--port", "3000"]
