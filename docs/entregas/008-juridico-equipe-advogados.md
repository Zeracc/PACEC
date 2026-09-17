# Entrega 008 — advogados e OABs na Equipe

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`005-juridico-intimacoes-djen.md`](005-juridico-intimacoes-djen.md),
> [`006-juridico-intimacao-processo.md`](006-juridico-intimacao-processo.md).

Status: implementado e **validado pelo responsável no painel** em 16/09/2026
(Equipe, cadastro, interface, filtro e acesso por papel). Nenhuma migration,
nenhuma tabela nova, nenhuma mensagem enviada. Sem publicação em produção.

Produto afetado: **Jurídico**. Branch `feat/juridico-equipe-advogados`, a
partir de `feat/juridico-intimacao-processo` (`1a8f6a3`), porque as entregas
005 a 007 ainda não estão em `main`.

## Pedido

> Migrar Advogados e OABs para a aba Equipe. O cadastro do advogado deve ser
> feito logo de início, para que o sistema busque as intimações e os processos
> ligados à OAB.

## Decisões do responsável

| Pergunta                      | Decisão                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Processos ligados à OAB       | Listar os processos citados nas intimações e indicar os já cadastrados; cadastrar continua manual, com cliente e vínculo |
| Cadastro inicial              | Separar cadastro de acesso e cadastro de advogado (revisão após o primeiro uso, abaixo)                                  |
| Permissão                     | Equipe visível ao `MANAGER`, que vincula e desvincula OAB, mas não cria usuário nem troca papel                          |
| O que fica na tela Intimações | Comunicações, filtro por advogado, situação da consulta (só leitura) e tribunais defasados                               |

## O que mudou

| Onde                                                | Mudança                                                                                                                                                                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/juridico-web/app/(authenticated)/team`        | Duas abas. **Acessos**: membros e **Novo acesso**, sem OAB; depois de criar, um botão opcional leva ao cadastro de advogado. **Advogados**: **Cadastrar advogado** (acesso, OAB, seccional, busca e registros num único cartão), desvincular, consultar agora, intimações |
| Mesma tela                                          | **Processos** abre logo abaixo da linha do advogado: número CNJ, tribunais, publicações e novas, última; link para o processo cadastrado ou **Cadastrar processo** (só TJMG, a mesma regra da API)                                                                        |
| `apps/juridico-web/app/styles/theme.css`            | Texto da caixa de marcar (`.check`) legível no tema escuro                                                                                                                                                                                                                |
| `apps/juridico-web/app/(authenticated)/intimations` | Sem ações de OAB. Tabela **Consulta por advogado** só com quem tem OAB, com link para Equipe                                                                                                                                                                              |
| `apps/juridico-web/app/(authenticated)/processes`   | `/processes?numero=<CNJ>` abre o cadastro com o número preenchido; nome, cliente e WhatsApp continuam obrigatórios                                                                                                                                                        |
| `apps/juridico-web/src/components/app-shell.tsx`    | Equipe no menu para `OWNER`, `ADMIN` e `MANAGER`                                                                                                                                                                                                                          |
| `apps/juridico-web/src/lib/team-access.ts`          | Quem vê Equipe, quem cria usuário, quem cuida de OAB (espelha `users:read`, `users:manage` e o controller do DJEN)                                                                                                                                                        |
| `packages/judicial-store/src/djen.ts`               | `listLawyerProcesses`: agrupa as comunicações do advogado pelos dígitos do CNJ (com e sem máscara), inclusive as anteriores ao vínculo e as de OAB já desvinculada, e liga ao processo **do mesmo escritório**. Só leitura                                                |
| `apps/juridico-api/src/judicial-djen.controller.ts` | `GET /judicial/djen/lawyers/:userId/processes` (Swagger, sob sessão)                                                                                                                                                                                                      |

### Regras preservadas

- A OAB só é vinculada com `identityVerified: true`, depois que quem cadastra
  marca os registros encontrados no DJEN (entrega 005). Só o número informado
  vem marcado; sufixo e nome diferente são marcados conscientemente, e nome
  diferente aparece como aviso. Clicar em **Cadastrar advogado** é a
  confirmação; a caixa separada "Conferi que…" saiu.
- O advogado continua sendo um acesso do painel (`judicial.lawyer_oabs.user_id`),
  porque é ele quem recebe os alertas.
- Nenhum processo é criado a partir de intimação. Processo sem cliente e
  vínculo aprovado não é consultado nem avisado (guardrails 3.4).
- Não há segunda forma de cadastrar usuário nem de vincular OAB: a tela usa
  `POST /users` e as rotas do DJEN que já existiam (guardrails 3.6).
- `MANAGER` vê a tabela de membros só para leitura; alterar usuário continua
  exigindo `users:manage`.
- Cruzamento por número CNJ restrito ao escritório, como na entrega 006.

## Verificações executadas

| Verificação                                                    | Resultado                                                                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `bun install --frozen-lockfile` no worktree limpo              | 1166 pacotes, sem alteração do lockfile                                                                             |
| `bun run lint`                                                 | 21/21                                                                                                               |
| `bun run typecheck`                                            | 21/21                                                                                                               |
| `bun run test:juridico`                                        | 125 testes + 5 da API, 0 falhas                                                                                     |
| `bun run build`                                                | 21/21, com `NEXT_PUBLIC_JURIDICO_API_URL` e `NEXT_PUBLIC_API_URL` definidos (o worktree não tem `.env`)             |
| Prettier nos arquivos alterados                                | Sem apontamento                                                                                                     |
| Consulta nova no PostgreSQL jurídico real, **somente leitura** | 1 advogado: 25 processos para 39 comunicações, iguais à contagem independente; 1 já cadastrado; 13 ms. Só contagens |

Testes novos:

| Arquivo                                              | Cobre                                                                                                                                                            |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/judicial-store/src/djen.test.ts`           | agrupamento com e sem máscara, tribunais, contagem de novas, edital sem número, processo do próprio escritório ligado e de outro não, isolamento entre advogados |
| `apps/juridico-web/src/lib/djen-intimations.test.ts` | formatação do CNJ, link do processo cadastrado, atalho de cadastro só no TJMG                                                                                    |
| `apps/juridico-web/src/lib/team-access.test.ts`      | gestor vê Equipe e cuida de OAB, mas não cria usuário; `AGENT`/`VIEWER` não veem                                                                                 |
| `apps/juridico-api/src/http.test.ts`                 | rota nova registrada e protegida por sessão                                                                                                                      |

## Validação do responsável (16/09/2026)

Feita no painel em execução (`bun run dev:juridico`, banco jurídico local),
depois da revisão descrita no fim deste documento.

| Item              | Resultado                                   |
| ----------------- | ------------------------------------------- |
| Equipe e cadastro | Validado                                    |
| Interface         | Validada                                    |
| Filtro            | Validado                                    |
| Acesso por papel  | Validado: `MANAGER` não vê o que `ADMIN` vê |

## O que NÃO foi testado

- **Cadastro de processo pelo atalho "Cadastrar processo"** com envio do
  formulário: o número chega preenchido; o cadastro em si é o da tela
  Processos, sem alteração.
- **Advogado sem acesso ao painel**: não existe; a OAB fica ligada a um
  usuário, que recebe os alertas. Mudar isso exige migration e decisão.

## Operação

1. Nenhuma migration.
2. Reinicie `bun run dev:juridico`: a API não recarrega `packages/*`, e a
   rota nova só existe depois do reinício.
3. Crie o acesso em **Equipe → Acessos**. Em **Equipe → Advogados**, clique
   em **Cadastrar advogado**, escolha o acesso, informe OAB e seccional,
   busque no DJEN e marque os registros do advogado.

## Reversão

Reverter os commits devolve a gestão de OAB à tela Intimações e a Equipe só
para `OWNER`/`ADMIN`. Não há dado novo a desfazer.

## Revisão após o primeiro uso (16/09/2026)

O responsável usou a primeira versão e apontou:

| Problema                                                                                                         | Correção                                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Caixa de marcar enorme, quadrada, no meio da página, com texto escuro (também existia em Intimações desde a 005) | Classe `.check` do painel e cor do texto no tema escuro                                           |
| Criar usuário "com OAB" jogava para a seção de baixo e abria **Vincular OAB** sozinho                            | Nada abre sozinho; cadastro de acesso e cadastro de advogado separados em abas                    |
| Seção **Advogados e OABs** confusa: fluxo espalhado pela página, tabela de registros com amostra de tribunais    | Um cartão com acesso, OAB, seccional, busca e lista curta de registros; processos abaixo da linha |
| Botões sem estilo ("Buscar registros no DJEN", "Vincular selecionados")                                          | Botões com as classes do painel                                                                   |
