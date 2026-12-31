# syntax=docker/dockerfile:1

# ==============================================================================
# Stage 1: Build frontend (Vite) and bundle backend server (esbuild)
# ==============================================================================
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

ARG VITE_BUILD_ID=local
ENV VITE_BUILD_ID=${VITE_BUILD_ID}

COPY . .
RUN npm run build && npm run build:server

# ==============================================================================
# Stage 2: Minimal non-root production runtime
# ==============================================================================
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV APP_ENV=production
ENV PORT=3000
ENV DOCKER_CONTAINER=true

RUN addgroup -S apigrade && adduser -S apigrade -G apigrade

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY --from=builder --chown=apigrade:apigrade /app/dist ./dist
COPY --from=builder --chown=apigrade:apigrade /app/dist-server ./dist-server
COPY --from=builder --chown=apigrade:apigrade /app/drizzle ./drizzle
COPY --from=builder --chown=apigrade:apigrade /app/public ./public

USER apigrade
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist-server/server.js"]
