# KAVERN institucional

Landing independente do PACEC. Todas as páginas, componentes, animações e imagens institucionais foram preservados aqui. Esta pasta não integra os workspaces nem as imagens Docker do PACEC.

Execute os comandos dentro desta pasta:

```sh
bun install
bun run dev
```

Acesse http://localhost:3002. Para produção: `bun run build` e `bun run start`. Configure `NEXT_PUBLIC_SITE_URL` com o domínio institucional antes do build. Não precisa de banco de dados, API ou arquivo `.env` do PACEC.

## Transferência para outro repositório

A landing está versionada na branch `feat/kavern-landing`, separada da branch de publicação do PACEC.

Copie o conteúdo desta pasta para a raiz do novo repositório, incluindo `.gitignore`, `.env.example` e `bun.lock`. Não copie `node_modules`, `.next` ou arquivos `.env` locais. Execute `bun install --frozen-lockfile` e `bun run build` no novo local. Não é necessário copiar nenhum arquivo de `apps` ou `packages` do PACEC.

Enquanto estiver neste monorepo, configure a raiz do projeto na plataforma de hospedagem como `sites/kavern`. Após a transferência, use a raiz do novo repositório.
