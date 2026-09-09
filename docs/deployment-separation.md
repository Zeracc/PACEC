# Publicação do PACEC e do site institucional

O deploy do PACEC inclui `apps/web` (painel, login, propostas, pagamentos e cadastro público), `apps/api`, `apps/worker` e os pacotes compartilhados. A rota `/` encaminha para `/login`.

O site institucional foi separado em `sites/kavern`, como projeto Next.js independente, e permanece localmente para uma publicação futura. Essa pasta não integra os workspaces do monorepo e é excluída do contexto Docker. As rotas institucionais `/solucoes`, `/quem-somos` e `/legal` não são servidas pelo PACEC.

Para validar o PACEC, execute `bun run check` na raiz. Os arquivos de Docker Compose continuam publicados a partir da raiz do repositório.

Antes de iniciar esta versão em produção, aplique as migrações com `bun run db:deploy` usando a configuração do ambiente de destino. A versão inclui a migração `20260813223000_company_onboarding_portal`, necessária para o cadastro de empresas após o pagamento. Configure `PUBLIC_APP_URL` e a URL pública do painel para o domínio do PACEC, e não para o domínio institucional.
