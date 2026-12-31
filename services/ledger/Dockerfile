# Advarix Studio credit ledger. Build from this folder: docker build -t advarix-ledger .
# Needs DATABASE_URL and LEDGER_SHARED_SECRET at run time (from the host's secret store, never baked in).
# Optional: APP_URL (wakes the app every 15 minutes), BREAKER_* thresholds, PORT (default 8080).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Migrations are idempotent and run in a transaction each; run one instance while a new migration applies.
CMD ["sh", "-c", "node dist/migrate.js && exec node dist/server.js"]
