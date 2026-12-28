# Build the Vite frontend and bundled Express server.
FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
RUN npm install --include=dev

COPY . .
RUN npm run build:render
RUN npm prune --omit=dev

# Small runtime image: no compiler or development dependencies.
FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server

EXPOSE 8080
CMD ["node", "dist-server/server.js"]
