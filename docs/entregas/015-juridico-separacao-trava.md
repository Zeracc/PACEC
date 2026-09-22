# Entrega 015 — separação do Jurídico, etapa 1: a trava

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`deployment-separation.md`](../deployment-separation.md),
> [entrega 014](014-juridico-implantacao-container.md).

Status: implementado e verificado por teste em 22/09/2026. **Pendente de
validação do responsável.** Nenhum comportamento mudou: é só um teste e um
manifesto.

Branch `feat/juridico-separacao-1-trava`, empilhado sobre
`feat/juridico-implantacao-container` (014). Merge em ordem: 014, depois esta.

## Pedido

O Contábil vai ficar parado por um bom tempo. O responsável decidiu, em
22/09/2026, separar o schema do banco do Jurídico e deixar o Jurídico pronto
para virar um repositório próprio, em cinco etapas, cada uma mesclada por
vez:

1. **trava** (esta entrega);
2. banco próprio do Jurídico: schema, migrations e repositórios;
3. religar `auth`, `crm`, `judicial-store` e os apps ao banco novo;
4. o Jurídico para de gravar na outbox do Contábil;
5. script, testado num clone, que gera o repositório do Jurídico com o
   histórico do Git.

Decisões do responsável na mesma data: pacotes sem banco continuam
compartilhados até a divisão e são copiados nela; o repositório novo mantém o
histórico; os dados dos bancos local e contábil são demonstrativos e podem ser
apagados **nesta conversa**; o banco demo das gravações
(`pacec-juridico-demo-db`, entrega 013) fica preservado.

## O que foi feito

`scripts/juridico-repo/manifesto.json` é a lista única do que pertence ao
Jurídico: os três apps, os pacotes só dele, os compartilhados sem banco, a
infraestrutura que vai junto (`apps/ocr`, o PaddleOCR do captcha do eproc) e
as **pendências** — o que o Jurídico ainda alcança do Contábil, cada uma com a
etapa que a resolve:

| Pendência           | Por que o Jurídico alcança                                                  | Etapa |
| ------------------- | --------------------------------------------------------------------------- | ----- |
| `packages/database` | schema Prisma único com as 44 tabelas dos dois produtos                     | 2     |
| `packages/auth`     | depende do banco e é usado pela API contábil                                | 3     |
| `apps/api`          | `dependency-topology.test.ts` compara a versão do NestJS com a API contábil | 3     |

`scripts/juridico-repo/separacao.test.ts`, no `test:juridico` (e portanto no
`check` e no `pre-push`), calcula tudo o que os apps do Jurídico alcançam e
exige que caiba no manifesto. Segue três caminhos, porque um só erraria:

- `package.json` (`dependencies`, `devDependencies`, `peerDependencies`);
- imports reais no código — `from`, `import '…'`, `import()`, `require()`;
  comentário que cita um pacote não conta;
- caminhos relativos que saem do diretório: é assim que o
  `typescript-config` entra (pelo `extends` do tsconfig), que o
  `eslint-config` entra (pelo `eslint.config.mjs` da raiz, herdado pelo lint
  de cada app) e que o teste de topologia lê o `package.json` da API contábil.

Quatro verificações: o manifesto só cita diretórios que existem; o que é
alcançado e não está no manifesto aparece com o arquivo por onde entrou; uma
pendência resolvida obriga a tirá-la da lista; um compartilhado que passe a
alcançar o banco quebra o teste.

## O que o levantamento encontrou

- O Jurídico usa **21 das 44 tabelas** (contagem de linhas no banco local).
  A busca por nome no código achava 13: o resto chega pelos repositórios
  compartilhados de `packages/database/src/repositories.ts` (4.294 linhas),
  como `Session` no login.
- **56 eventos `DOMAIN_EVENT` parados em `OutboxMessage`**, o último em
  17/09, depois da separação dos bancos. Os repositórios compartilhados gravam
  um evento a cada lead; quem os consome é o worker contábil, que não roda no
  Jurídico. Crescem para sempre. Resolvido na etapa 4.

## Verificações executadas

| Verificação                                       | Resultado                          |
| ------------------------------------------------- | ---------------------------------- |
| `separacao.test.ts`                               | 4 pass / 0 fail                    |
| Mutação: pacote do Jurídico importa `apps/worker` | falha, aponta o arquivo de entrada |
| Mutação: pendência que deixou de ser alcançada    | falha em `resolvidos`              |
| Mutação: `logger` com `import '@pacec/database'`  | falha                              |

A terceira mutação passou na primeira versão: a regex não pegava import sem
`from`. Corrigido antes do commit.

## O que **não** foi testado

- O teste lê arquivos; não roda um build fora do monorepo. Isso é a etapa 5.
- `apps/ocr` é declarado no manifesto, mas não é alcançado por nenhum import:
  o eproc fala com ele por HTTP. O teste não prova que ele é necessário.

## Como reverter

Apagar `scripts/juridico-repo/` e tirar `scripts/juridico-repo` do
`test:juridico` no `package.json`.
