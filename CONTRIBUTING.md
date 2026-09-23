# Contribuindo com o PACEC

Leitura obrigatória antes de qualquer alteração: [guardrails.md](guardrails.md).

## Pré-requisitos

Use Bun 1.3 ou superior. Após clonar o repositório, instale as dependências com `bun install`.

## Fluxo de trabalho

Crie uma branch a partir de `main`, faça mudanças pequenas e coesas e abra uma pull request. Antes de enviar, execute:

```bash
bun run check
```

O `check` **exige Docker em execução**: ele inclui `bun run test:crm`, que sobe o
container `pacec-postgres-test` (porta `5433`), aplica as migrações e valida a
separação de dados entre organizações contra o PostgreSQL real. O container usa
`tmpfs`, então é descartável e recriado sozinho a cada execução — não é preciso
prepará-lo à mão. Com o Docker parado, o `check` falha na subida do container, e
o hook `pre-push` bloqueia o envio.

Para aplicar a formatação automaticamente, use `bun run format`.

## Convenções de código

- Use TypeScript estrito; não introduza `any` sem justificativa explícita.
- Use `camelCase` para variáveis e funções, `PascalCase` para tipos, classes e componentes React, e `kebab-case` para nomes de arquivos e diretórios.
- Mantenha cada módulo focado em uma responsabilidade.
- Compartilhe contratos e utilitários exclusivamente por pacotes `@pacec/*`; aplicações não importam arquivos internos umas das outras.
- Ordene imports automaticamente pelo ESLint: efeitos colaterais, dependências externas, pacotes `@pacec/*` e, por fim, módulos relativos.
- Prefira imports nomeados. Imports padrão devem ser usados somente quando a dependência os exigir.

## Commits

Os commits seguem Conventional Commits e são validados localmente. Formato:

```text
tipo(escopo opcional): descrição curta no imperativo
```

Exemplos válidos:

```text
feat(leads): adiciona criação de lead
fix(webhook): trata assinatura ausente
chore: atualiza dependências
```

Os tipos mais usados são `feat`, `fix`, `docs`, `refactor`, `test`, `build`, `ci` e `chore`.

## Qualidade automatizada

O hook `pre-commit` executa lint e Prettier apenas nos arquivos preparados para commit. O hook `commit-msg` valida a mensagem. No CI, formatação, lint, checagem de tipos e build precisam passar antes da integração.

## Variáveis de ambiente

Copie `.env.example` para `.env` na raiz antes de iniciar o projeto. Nenhum segredo deve ser versionado. A API exige `DATABASE_URL` e `JWT_SECRET`; o worker exige `DATABASE_URL`; e a aplicação web exige `NEXT_PUBLIC_API_URL`. `API_PORT` e `WORKER_POLL_INTERVAL_MS` têm valores padrão.

Use `NODE_ENV=development` localmente, `NODE_ENV=staging` na homologação e `NODE_ENV=production` em produção. Cada aplicação valida seu schema no início: uma variável obrigatória ausente ou inválida interrompe a inicialização, sem mostrar valores sensíveis no erro. Os logs estruturados do pacote `@pacec/logger` mascaram chaves que representam senhas, tokens, secrets, chaves, credenciais e URLs de banco de dados.

## Banco de dados

O PostgreSQL local roda em Docker: desenvolvimento na porta `5432` e testes isolados na porta `5433`. Inicie os serviços com `bun run db:up`. Para aplicar migrações de desenvolvimento, use `bun run db:migrate -- --name nome_da_mudanca`; para executar a seed, `bun run db:seed`.

As migrações ficam em `packages/database/prisma/migrations` e devem ser versionadas. Nunca use `db push` em ambientes compartilhados. O reset de desenvolvimento (`bun run db:reset`) é destrutivo para o banco local; o reset de testes (`bun run db:test:reset`) afeta somente a base na porta `5433`. Execute `bun run test:database` para aplicar as migrações de teste e validar os repositórios contra PostgreSQL.

## Documentação da API

Com a API em execução, a documentação interativa está disponível em `http://localhost:3001/docs`. A especificação OpenAPI em JSON está em `http://localhost:3001/docs-json`. Todo endpoint novo deve incluir os decorators do `@nestjs/swagger` que descrevam sua finalidade, entradas e respostas.

## Autenticação local

Após `bun run db:seed`, o ambiente local possui o usuário `admin@pacec.local` com a senha `pacec-demo-password`. Essa credencial é exclusiva para desenvolvimento e nunca deve ser usada fora do banco local. O login grava cookies HTTP-only de access e refresh token; o primeiro dura 15 minutos por padrão e o refresh é rotativo.

## Provedor WhatsApp

Enquanto a integração externa não é configurada, use `WHATSAPP_PROVIDER=mock`. O provider mock atende o contrato interno, gera identificadores de mensagem e normaliza o formato de webhook para os testes. Execute `bun run test:whatsapp` para validar o contrato sem depender de um fornecedor externo.
