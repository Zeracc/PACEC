# Entrega 009 — remover Acompanhamentos do Jurídico

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`004-juridico-catalogo-servicos.md`](004-juridico-catalogo-servicos.md).

Status: implementado e verificado por teste e subida real em 16/09/2026.
**Pendente de validação do responsável no painel.** Nenhuma migration, nenhum
dado apagado, nenhuma mensagem enviada.

Produto afetado: **Jurídico**. Branch `feat/juridico-remover-acompanhamentos`,
a partir de `main` (`65e95d1`). Nada muda no Contábil: o módulo de follow-ups
continua em `@pacec/crm` e em `apps/api`/`apps/worker`.

## Pedido

> Página Acompanhamentos: deve ser removida, a não ser que tenha utilidade
> comprovada para o PACEC Jud.

## Por que não tem utilidade no Jurídico

A tela era cópia da tela do Contábil (`1a44b88`), como as seções de
Configurações removidas na entrega 004.

| Evidência                                                                                                                                                                                         | Onde                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| O worker jurídico só consulta processos, entrega mensagens de `judicial.deliveries` e varre o DJEN. Não executa `FollowUp` nem `OutboxMessage`: um acompanhamento agendado nunca seria enviado.   | `apps/juridico-worker/src/main.ts`                 |
| Para `OWNER`/`ADMIN` a tela pedia `GET /dead-letters`, rota que só existe na API contábil. A carga inteira falhava com 404.                                                                       | `apps/api/src/compliance/compliance.controller.ts` |
| **Agendar follow-up** (Conversas) exige sequência ativa. O banco jurídico tem 0 `FollowUpSequence` e a tela de sequências saiu na entrega 004: o botão sempre respondia 400.                      | `packages/crm/src/followups/followups.service.ts`  |
| As 14 linhas de `FollowUp` no banco jurídico (5 `PENDING`, 7 `SENT`, 2 `FAILED`, todas `LEAD_NURTURE`) foram criadas em 0,4 s em 11/09/2026, com `updatedAt` igual a `createdAt`. Não vêm de uso. | consulta somente leitura em `pacec_juridico`       |

## O que mudou

| Onde                                                  | Mudança                                                                                                                     |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `apps/juridico-web/app/(authenticated)/follow-ups`    | Página removida                                                                                                             |
| `apps/juridico-web/src/components/app-shell.tsx`      | Item **Acompanhamentos** fora do menu                                                                                       |
| `apps/juridico-web/app/(authenticated)/dashboard`     | Saem **Follow-ups atrasados** (atenção e saúde operacional) e **Abrir central de acompanhamentos**                          |
| `apps/juridico-web/app/styles/dashboard.css`          | Com três indicadores em duas colunas, o último ocupa a linha inteira                                                        |
| `apps/juridico-web/app/(authenticated)/conversations` | Sai o botão **Agendar follow-up**                                                                                           |
| `apps/juridico-web/src/lib/types.ts`                  | Sai o tipo `FollowUp`, sem uso                                                                                              |
| `apps/juridico-api/src/app.module.ts`                 | `FollowUpsController` e `FollowUpsService` fora do módulo: `/follow-ups` e `/follow-up-sequences` respondem 404 no Jurídico |
| `apps/juridico-api/src/http.test.ts`                  | Regressão: as duas rotas respondem 404                                                                                      |

As linhas antigas de `FollowUp` ficaram no banco. Apagar dados é decisão do
responsável (guardrails 6.1 e 11).

## Verificações executadas

| Verificação                                     | Resultado                                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `http.test.ts` com o módulo antigo              | Falha: `/follow-ups` respondeu 401 (rota existia), esperado 404                                               |
| `http.test.ts` com a correção                   | 2 testes, 0 falhas                                                                                            |
| `bun run check`                                 | lint 21/21, typecheck 21/21, `test:juridico` 127 testes + 5 da API, 0 falhas, build 21/21                     |
| Prettier nos arquivos alterados                 | Sem apontamento com `--end-of-line auto` (CRLF, registrado na entrega 005)                                    |
| `bun run dev:juridico` (subida real, encerrada) | API `/follow-ups` e `/follow-up-sequences` 404; painel `/follow-ups` 404, `/dashboard` e `/conversations` 200 |

O primeiro `bun run check` falhou no typecheck do painel porque
`apps/juridico-web/.next/types` (gerado, fora do Git) ainda citava a página
removida. Apagar essa pasta resolve; um checkout limpo não tem o problema.

## O que NÃO foi testado

- Painel no navegador com sessão (menu, Painel nos dois temas e Conversas sem o
  botão): a verificação foi por build, rota e subida.

## Achado fora do escopo (sem alteração)

`OutboxMessage` no banco jurídico tem 56 linhas `PENDING` criadas entre 11 e
17/09/2026 (UTC). Serviços de `@pacec/crm` (conversas, leads, agenda) gravam
na outbox, que o worker jurídico não consome (guardrails 3.3). O gráfico
**Fluxo de mensagens** do Painel mostra essa fila. A agenda também agenda
lembretes em `FollowUp` que ninguém executa. Precisa de decisão do
responsável.

## Reversão

Reverta o commit desta entrega. Não há migration nem dado a restaurar.
