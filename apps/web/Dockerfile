# syntax=docker/dockerfile:1.6
FROM node:20-alpine AS base
WORKDIR /app
COPY package.json ./
# pnpm — use corepack or install
RUN corepack enable && corepack prepare pnpm@9 --activate || npm i -g pnpm@9

FROM base AS development
COPY . .
CMD ["pnpm", "dev", "--host", "0.0.0.0", "--port", "5173"]

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile || pnpm install
RUN pnpm build

FROM nginx:alpine AS production
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
