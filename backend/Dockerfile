# Production image for the CLM API.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
# tini forwards signals so the API shuts down cleanly (drains requests, stops the scheduler).
RUN apk add --no-cache tini && mkdir -p /app/storage && chown node:node /app/storage
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1
# Apply pending migrations, then start. Migrations are idempotent and run under a lock.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "node dist/db/cli.js migrate && exec node dist/server.js"]
