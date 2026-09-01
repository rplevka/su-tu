# syntax=docker/dockerfile:1.6
FROM node:20-alpine AS base
WORKDIR /app
# pnpm — use corepack (respects packageManager field pnpm@11.25)
RUN corepack enable

FROM base AS development
# For dev the compose file mounts the whole monorepo at /app and runs
# `pnpm install` at startup, so no COPY needed here. Keep image lean.
# `pnpm-workspace.yaml` symlinks require the full workspace to be mounted.
CMD ["pnpm", "--filter", "@su-tu/web", "dev", "--host", "0.0.0.0", "--port", "5173"]

FROM base AS build
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @su-tu/web build

FROM nginx:alpine AS production
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
