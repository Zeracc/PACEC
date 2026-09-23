# Entrega 016 — separação do Jurídico, etapa 2: banco próprio

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 015](015-juridico-separacao-trava.md).

Status: implementado e verificado por teste em 22/09/2026. **Pendente de
validação do responsável.** O runtime **ainda não usa** o pacote novo: a troca
é a etapa 3. Nenhum banco com dados foi alterado.

Branch `feat/juridico-separacao-2-banco`, empilhado sobre
`feat/juridico-separacao-1-trava` (015). Merge em ordem: 014, 015, esta.

## O que foi feito

`packages/juridico-database` (`@pacec/juridico-database`) é o banco próprio do
Jurídico: schema Prisma, migrations, client e repositórios, no mesmo formato
do `@pacec/database`, para a troca da etapa 3 ser só de import.

| Parte                                               | Conteúdo                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `prisma/schema.prisma`                              | 28 das 44 tabelas e 16 dos 27 enums                                                                                |
| `prisma/migrations/20260922120000_juridico_inicial` | cria as 28 tabelas do zero; nenhum `DROP`                                                                          |
| `prisma.config.ts`                                  | lê só o `.env.juridico`; banco de testes `pacec_juridico_test` no container descartável                            |
| `src/client.ts`                                     | client com chave global própria (`pacecJuridicoPrisma`), para não se confundir com o do Contábil no mesmo processo |
| `src/repositories.ts`                               | os repositórios compartilhados menos as 9 classes das tabelas do Contábil (3.215 de 4.294 linhas)                  |
| `scripts/preparar-bancos-de-teste.ts`               | cria `pacec_juridico_test` e `pacec_juridico_shadow` no container de testes; recusa qualquer outro servidor        |

### Como as 28 tabelas foram escolhidas

Pelo que o código do Jurídico alcança, não pelo nome: repositórios que ele
chama (`crm`, `auth`, `judicial-store`, apps), Prisma direto e SQL escrito à
mão. Ficaram também tabelas de recursos do Contábil que o código do Jurídico
**ainda consulta** — `FollowUp`, `FollowUpSequence`, `FollowUpStep`,
`MessageTemplate`, `OutboxMessage`, `BusinessProcess`,
`ProcessChecklistItem`, `ProcessedWebhookEvent` — porque o Painel mostra
contagens delas (`dashboard.summary` e `dashboard.metrics`). Tirá-las muda o
Painel e fica para uma etapa própria de poda, com a sua validação.

Saíram 16 tabelas: proposta, venda, pagamento, documentos do lead, abertura
de empresa, alertas do lead, mídia de mensagem, preços e requisitos de
documento do serviço.

### Mudanças de formato nas respostas (efeito na etapa 3)

O compilador apontou `include` de tabelas que saíram. Foram retirados; nenhum
é lido pelo painel do Jurídico:

- `messages[].media` (conversa, detalhe do lead, dados do contato): o painel
  lê `message.media?.[0]`, e a API do Jurídico nem tem a rota `/media` que ele
  chamaria. A tabela `MessageMedia` está vazia no banco jurídico.
- `services[].prices` e `documentRequirements` (lista de serviços, detalhe do
  lead): só aparecem num tipo opcional do painel.
- No detalhe do lead: `alerts`, `proposals`, `sales`, `documents` e
  `businessProcesses[].sale`. Os alertas do painel são os judiciais
  (`/judicial/...`), outra tabela.

## Verificações executadas

| Verificação                                            | Resultado                                                                           |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `migrate:check` (migrations = schema)                  | "No difference detected"; roda no `test:juridico`                                   |
| Migrations antigas → schema novo                       | só remoções do Contábil (ver abaixo)                                                |
| Migration nova + migrations `judicial` num banco vazio | 28 tabelas `public` + 11 `judicial`; todas as FKs do `judicial` encontraram destino |
| `schema.test.ts`                                       | 3 pass / 0 fail                                                                     |
| Mutação: `Sale` volta ao schema                        | falha                                                                               |
| Mutação: `prisma.config.ts` lendo `.env`               | falha                                                                               |
| Typecheck, lint e Prettier do pacote                   | limpos                                                                              |
| Imagem `juridico-api` com o pacote novo                | compila                                                                             |

Comparando o resultado das 35 migrations antigas com o schema novo (93
comandos): 16 `DROP TABLE` e 11 `DROP TYPE` do Contábil, as chaves
estrangeiras dessas tabelas e as duas que apontavam para elas
(`BusinessProcess.saleId`, `ProcessChecklistItem.requirementId`, que ficam
como coluna simples). **Nenhuma coluna das 28 tabelas muda.**

Sobra a divergência antiga entre migrations e schema: 8 `DEFAULT` em `id`, 1
em `ProcessedWebhookEvent.updatedAt` e 1 índice renomeado. No banco novo, o
`id` vem do Prisma. Os quatro `INSERT` escritos à mão nessas tabelas (todos em
`Notification`, no `judicial-store`) já passam o `id`.

## Encontrado no caminho

**As imagens Docker do Contábil já não compilavam na `main`.** O
`apps/api/Dockerfile` (e os do `web` e do `worker`) instala com
`--frozen-lockfile` a partir de uma lista fixa de `package.json`, e a lista
não tem `crm`, `djen-collector` nem `pacec-eproc-collector`, que entraram no
workspace depois: `error: Workspace dependency "@pacec/crm" not found`. Não foi
corrigido — o Contábil está parado e a decisão é do responsável. Os seis
Dockerfiles ganharam a linha do pacote novo, sem a qual as imagens do
Jurídico também quebrariam.

## O que **não** foi testado

- Nada roda com o pacote novo ainda: API, worker e testes do CRM continuam no
  `@pacec/database`. É a etapa 3.
- Os bancos com dados (local `pacec-juridico-db` e demo
  `pacec-juridico-demo-db`) não foram tocados. Migrá-los junto com a troca é a
  etapa 3: o código atual ainda consulta tabelas que o schema novo não tem.

## Como reverter

Apagar `packages/juridico-database`, tirar a linha dele dos seis Dockerfiles,
do `.gitignore`, do `db:generate` e do `test:juridico`, e rodar `bun install`.
