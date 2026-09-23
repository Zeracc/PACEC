# Painel do PACEC Jurídico.
#
# ATENÇÃO à URL da API: o painel chama a API **pelo navegador do usuário**
# (apps/juridico-web/src/lib/api.ts), e o next.config.ts embute
# NEXT_PUBLIC_JURIDICO_API_URL no build. Então o valor precisa ser a URL
# **pública** da API — nunca o nome do serviço no Compose, que só existe dentro
# da rede do Docker. Trocar a URL pública exige reconstruir esta imagem.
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
ARG NEXT_PUBLIC_JURIDICO_API_URL
# Falha cedo, e não com um painel publicado que não fala com a API.
RUN test -n "$NEXT_PUBLIC_JURIDICO_API_URL" || \
  (echo 'NEXT_PUBLIC_JURIDICO_API_URL é obrigatório no build do painel.' && exit 1)
ENV NEXT_PUBLIC_JURIDICO_API_URL=$NEXT_PUBLIC_JURIDICO_API_URL
COPY . .
RUN bun run --filter @pacec/juridico-database generate && bun run --filter @pacec/juridico-web build

FROM oven/bun:1.3.14-alpine AS runner
WORKDIR /workspace
ENV SERVICE_NAME=juridico-web
ENV PORT=3102
ENV HOSTNAME=0.0.0.0
COPY --from=builder --chown=bun:bun /workspace /workspace
USER bun
EXPOSE 3102
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:3102/login || exit 1
# `next start` direto: o script do pacote usa --env-file=../../.env.juridico,
# que não existe na imagem.
CMD ["bunx", "next", "start", "apps/juridico-web", "--port", "3102", "--hostname", "0.0.0.0"]
