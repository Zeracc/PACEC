# Worker do PACEC Jurídico: fila de consultas (PJe/eproc via Playwright),
# varredura do DJEN e despacho das entregas de WhatsApp.
#
# Base diferente das outras duas imagens de propósito: este é o único processo
# que abre um navegador. A imagem oficial do Playwright já traz o Chromium e as
# bibliotecas de sistema que ele exige, o que a alpine do Bun não tem. A versão
# da tag tem que acompanhar o playwright dos pacotes tjmg-collector e
# pacec-eproc-collector (^1.58.0) — divergir quebra a coleta.
#
# NODE_ENV não é production de propósito: src/main.ts recusa subir nesse modo
# até a homologação terminar (guardrails 3.3).
FROM mcr.microsoft.com/playwright:v1.58.0-noble AS runtime
WORKDIR /workspace

# O Bun instala as dependências do workspace; o Node roda o worker, como no
# desenvolvimento (o start do pacote usa `node --import tsx`).
COPY --from=oven/bun:1.3.14 /usr/local/bin/bun /usr/local/bin/bun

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

COPY . .
RUN bun run --filter @pacec/juridico-database generate

ENV SERVICE_NAME=juridico-worker
# O Chromium já vem na imagem; sem isto o Playwright procura em ~/.cache.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
USER pwuser
# Entrada direta: o start do pacote usa --env-file=../../.env.juridico, que não
# existe na imagem. O ambiente vem do `env_file` do Compose.
CMD ["node", "--import", "tsx", "apps/juridico-worker/src/main.ts"]
