# Entrega 017 — separação do Jurídico, etapa 3: religar

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 016](016-juridico-separacao-banco.md),
> [entrega 015](015-juridico-separacao-trava.md).

Status: implementado e verificado com o banco local migrado e subida real em
22/09/2026. **Pendente de validação do responsável.**

Branch `feat/juridico-separacao-3-religar`, empilhado sobre
`feat/juridico-separacao-2-banco` (016). Merge em ordem: 014, 015, 016, esta.

## O que mudou

O Jurídico deixou de alcançar qualquer código ou banco do Contábil. O manifesto
(`scripts/juridico-repo/manifesto.json`) ficou **sem pendências**, e o
`separacao.test.ts` passa com a lista vazia.

| Antes                                                   | Agora                                                                                                                        |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `@pacec/database` (schema único)                        | `@pacec/juridico-database` (entrega 016)                                                                                     |
| `@pacec/auth`, usado pelas duas APIs                    | `@pacec/juridico-auth`, cópia sobre o banco do Jurídico                                                                      |
| testes no `pacec_test`, com o schema do Contábil        | `pacec_juridico_test`, no mesmo container descartável                                                                        |
| testes em PGlite com as 35 migrations do Contábil       | com a migration do Jurídico                                                                                                  |
| `dependency-topology.test.ts` comparando a API contábil | compara só API, `auth` e `crm` do Jurídico                                                                                   |
| imagens gerando os dois clients Prisma                  | geram só o do Jurídico; `database`, `auth` e `generated` do Contábil ficam fora (só o `package.json`, exigido pelo lockfile) |

O `@pacec/auth` e o `@pacec/database` continuam no repositório, intactos, para
o Contábil.

### Scripts

| Comando                        | O que faz                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `juridico:db:deploy`           | migrations do Jurídico; **recusa** banco ainda no schema único e aponta a migração |
| `juridico:db:migrar-separacao` | leva um banco do schema único para o do Jurídico; simula, `-- --executar` aplica   |
| `juridico:db:test:deploy`      | sobe o container de testes, cria `pacec_juridico_test` e aplica as migrations      |
| `test:juridico`, `test:crm`    | passam a usar só o banco de testes do Jurídico                                     |

### A migração de bancos existentes

`packages/juridico-database/scripts/migrar-banco-existente.ts` compara o banco
com o schema do Jurídico e só aceita comandos de uma lista fechada: remover as
16 tabelas e os tipos do Contábil, as chaves estrangeiras delas, os `DEFAULT`
antigos de `id`/`updatedAt`, renomear índice e criar a coluna `canceledAt` de
bancos anteriores à entrega 014. Qualquer outro comando interrompe tudo antes de
alterar. Aplica numa transação só, junto com o registro da migration nova (mesmo
checksum que o Prisma calcula), e confere depois que não sobrou diferença.

## Bancos

| Banco                         | O que aconteceu                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Local `pacec-juridico-db`     | backup verificado (`backups/pacec-juridico-20260922T155435Z.dump`, 56 tabelas conferidas) e migrado               |
| Demo `pacec-juridico-demo-db` | **não alterado**. Dump em `backups/pacec-juridico-demo-20260922T155214Z.dump`; a migração foi ensaiada numa cópia |
| Testes `pacec_juridico_test`  | criado pelo `juridico:db:test:deploy`                                                                             |

No banco local saíram 16 tabelas; só `ServicePrice` tinha linhas (5, de
11/09), apagadas com a autorização do responsável nesta conversa. As 39 tabelas
que ficaram (28 `public` + 11 `judicial`) têm exatamente as mesmas linhas de
antes.

O demo fica no schema antigo porque o worktree de gravação
(`<diretorio-local-da-demo>`) ainda roda o código antigo, que consulta tabelas que o
schema novo não tem. Antes de gravar com o código novo: backup e
`juridico:db:migrar-separacao` apontando para ele. Na cópia, 94 comandos, todos
na lista; 0 linhas nas tabelas que saem; as 39 que ficam, idênticas.

## Verificações executadas

| Verificação                                          | Resultado                                                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `bun run format:check`                               | limpo                                                                                                 |
| `bun run check`                                      | exit 0: 157 + 19 + 11 testes, 0 falhas; `migrate:check` sem diferença                                 |
| Typecheck dos 23 pacotes com o schema novo           | passou sem nenhuma mudança de código além dos imports                                                 |
| `separacao.test.ts` com o manifesto sem pendências   | passa                                                                                                 |
| Migração na cópia do demo                            | 0 divergência nas 39 tabelas; `deploy` depois: "No pending migrations"                                |
| Mutação: coluna extra em `Lead` na cópia             | recusa `DROP COLUMN`, nada alterado (`Sale` continua lá)                                              |
| Trava do `deploy` num banco no schema único          | sai com código 1 e aponta a migração                                                                  |
| Migração do banco local                              | 55 → 39 tabelas, 0 divergência nas que ficaram; `migrate status` "up to date"                         |
| `bun run dev:juridico` real, depois de `bun install` | API, painel e worker no ar; log sem erro                                                              |
| Build das três imagens e pilha Compose               | compilam; só o client do Jurídico dentro; `/api/health` e `/login` respondem pela 8090                |
| Login e rotas com sessão                             | 200 em leads (lista e detalhe), conversas, 4 rotas do Painel, notificações, equipe, agenda, processos |

`/judicial-services` e `/judicial-offices` responderam 403 com o administrador
do bootstrap: o dono do sistema em `JURIDICO_SYSTEM_ADMIN_USER_IDS` é outro
usuário, que existe no banco. É a guarda funcionando. As duas rotas estão
cobertas por teste contra o schema novo.

## O que **não** foi testado

- Webhook de WhatsApp ponta a ponta com payload assinado, envio real e
  consulta real a tribunal.
- `/judicial-services` e `/judicial-offices` por HTTP com o dono do sistema
  (não temos a senha dele).
- O painel no navegador com sessão.
- `dependency-topology.test.ts` deixou de conferir a API contábil: o Contábil
  fica sem essa proteção até ter teste próprio.

## Como reverter

Reverter os commits desta branch devolve o código ao `@pacec/database`, mas
**não** o banco: ele já está no schema do Jurídico. Para voltar, restaure
`backups/pacec-juridico-20260922T155435Z.dump`.
