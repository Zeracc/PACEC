FROM oven/bun:1.3.14-alpine AS dependencies
WORKDIR /workspace
COPY package.json bun.lock turbo.json tsconfig.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/eslint-config/package.json packages/eslint-config/package.json
COPY packages/logger/package.json packages/logger/package.json
COPY packages/scheduling/package.json packages/scheduling/package.json
COPY packages/typescript-config/package.json packages/typescript-config/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/whatsapp/package.json packages/whatsapp/package.json
COPY apps/juridico-api/package.json apps/juridico-api/package.json
COPY apps/juridico-web/package.json apps/juridico-web/package.json
COPY apps/juridico-worker/package.json apps/juridico-worker/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/judicial/package.json packages/judicial/package.json
COPY packages/judicial-store/package.json packages/judicial-store/package.json
COPY packages/judicial-whatsapp/package.json packages/judicial-whatsapp/package.json
COPY packages/juridico-auth/package.json packages/juridico-auth/package.json
COPY packages/juridico-database/package.json packages/juridico-database/package.json
COPY packages/tjmg-collector/package.json packages/tjmg-collector/package.json
RUN bun install --frozen-lockfile --ignore-scripts

FROM dependencies AS builder
COPY . .
RUN bun run db:generate && bun run --filter @pacec/worker build

FROM oven/bun:1.3.14-alpine AS runner
WORKDIR /workspace
ENV NODE_ENV=production SERVICE_NAME=worker WORKER_HEALTH_FILE=/tmp/pacec-worker-ready
COPY --from=builder --chown=bun:bun /workspace /workspace
RUN mkdir -p /workspace/.data/documents && chown -R bun:bun /workspace/.data
USER bun
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD test -f /tmp/pacec-worker-ready || exit 1
CMD ["bun", "run", "--filter", "@pacec/worker", "start"]
