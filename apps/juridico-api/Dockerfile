# API do PACEC Jurídico.
#
# NODE_ENV NÃO é definido como production de propósito: apps/juridico-api/src/
# main.ts recusa subir nesse modo enquanto a homologação não terminar
# (guardrails 3.3). A imagem é publicável; destravar é decisão separada e por
# escrito.
#
# Os segredos não entram na imagem: .dockerignore exclui .env e .env.*. Quem
# sobe fornece o ambiente pelo `env_file` do Compose, com valores do
# .env.juridico — e só dele (guardrails 3.1).
FROM oven/bun:1.3.14-alpine AS dependencies
WORKDIR /workspace
COPY package.json bun.lock turbo.json tsconfig.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/juridico-api/package.json apps/juridico-api/package.json
COPY apps/juridico-web/package.json apps/juridico-web/package.json
COPY apps/juridico-worker/package.json apps/juridico-worker/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/crm/package.json packages/crm/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/djen-collector/package.json packages/djen-collector/package.json
COPY packages/eslint-config/package.json packages/eslint-config/package.json
COPY packages/judicial/package.json packages/judicial/package.json
COPY packages/judicial-store/package.json packages/judicial-store/package.json
COPY packages/judicial-whatsapp/package.json packages/judicial-whatsapp/package.json
COPY packages/juridico-auth/package.json packages/juridico-auth/package.json
COPY packages/juridico-database/package.json packages/juridico-database/package.json
COPY packages/logger/package.json packages/logger/package.json
COPY packages/pacec-eproc-collector/package.json packages/pacec-eproc-collector/package.json
COPY packages/scheduling/package.json packages/scheduling/package.json
COPY packages/tjmg-collector/package.json packages/tjmg-collector/package.json
COPY packages/typescript-config/package.json packages/typescript-config/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/whatsapp/package.json packages/whatsapp/package.json
RUN bun install --frozen-lockfile --ignore-scripts

FROM dependencies AS builder
COPY . .
RUN bun run --filter @pacec/juridico-database generate && bun run --filter @pacec/juridico-api build

FROM oven/bun:1.3.14-alpine AS runner
WORKDIR /workspace
ENV SERVICE_NAME=juridico-api
# Sem isto a API escuta em 127.0.0.1 e nada a alcança de fora do container.
ENV JURIDICO_API_HOST=0.0.0.0
ENV JURIDICO_API_PORT=3101
COPY --from=builder --chown=bun:bun /workspace /workspace
USER bun
EXPOSE 3101
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:3101/health || exit 1
# Entrada direta em vez de `bun run --filter ... start`: o script do pacote usa
# --env-file=../../.env.juridico, que não existe na imagem.
CMD ["bun", "apps/juridico-api/src/main.ts"]
