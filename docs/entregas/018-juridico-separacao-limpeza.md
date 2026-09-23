# Entrega 018 — separação do Jurídico, etapa 4: limpeza da outbox

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 017](017-juridico-separacao-religar.md),
> [entrega 003](003-juridico-separacao-atendimento-whatsapp.md).

Status: implementado e verificado por teste em 22/09/2026. **Pendente de
validação do responsável.**

Branch `feat/juridico-separacao-4-limpeza`, empilhado sobre
`feat/juridico-separacao-3-religar` (017). Merge em ordem: 014 a 017, esta.

## O que foi feito

O CRM do Jurídico gravava um `DOMAIN_EVENT` na `OutboxMessage` a cada mudança
de lead: `LeadStageChanged`, `LeadOwnerChanged`, `LeadWon`, `LeadLost` (três
lugares) e `LeadCreated`. Quem lê essa fila é o worker do Contábil, que não
roda no Jurídico (guardrails 3.3). Os eventos só acumulavam: **56 parados** no
banco local, o último de 17/09.

- Os seis pontos foram removidos de `leads.service.ts`,
  `conversations.service.ts` e `appointments.service.ts`. Só remoções: nada
  mais dependia deles.
- Teste de regressão em `packages/crm/src/isolation.integration.test.ts`:
  mover, atribuir, encerrar e desqualificar um lead não gravam nada na
  outbox. **Falhava antes** da remoção (3 eventos) e passa depois.
- Os 56 eventos do banco local foram apagados, com autorização do responsável
  nesta conversa. O backup do começo da etapa 3 ainda os contém.

A tabela `OutboxMessage` continua no schema: o Painel ainda a conta
(`dashboard.metrics`). Tirá-la é a poda, que depende da validação do
responsável sobre o que sai do Painel.

## Defeito encontrado: a resposta digitada no painel não é enviada

**Não corrigido nesta etapa.** Registrado no guardrails (seção 12) e em
`docs/problemas-recorrentes.md`, item 14.

`POST /conversations/:id/messages` (`ConversationsService.sendMessage`, do
`@pacec/crm`) grava a mensagem como `QUEUED` e põe um `WHATSAPP_SEND` na
`OutboxMessage`. No Jurídico, **ninguém consome essa fila**:

| Evidência | O que mostra                                                                                                                                                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Código    | nada em `apps/juridico-worker`, `judicial-store` ou `judicial-whatsapp` lê `WHATSAPP_SEND` nem `Message` com status `QUEUED`                                   |
| Histórico | `git log -S` nunca registrou o worker do Jurídico consumindo a outbox; o guardrails 3.3 proíbe                                                                 |
| Banco     | nenhum `WHATSAPP_SEND` jamais existiu; as 21 respostas humanas gravadas são de 10 e 11/09, sem `clientMessageId` nem id do provedor — não vieram deste caminho |

As respostas do **robô** saem normalmente, por `judicial.deliveries` e pelo
worker do Jurídico. É a resposta de **uma pessoa**, digitada no painel, que
fica em "na fila" para sempre. A entrega 003 dizia que o `whatsappInstanceId`
na conversa "permite responder pelo painel": é condição necessária, não
suficiente.

A correção provável é mandar a resposta do painel pelo mesmo caminho do robô
(`judicial.deliveries`), com a janela de 24 horas, consentimento, opt-out e
circuit breaker (guardrails 3.5). Muda o fluxo de envio e precisa de
validação com o número real: fica para uma entrega própria, com autorização.

Não reproduzido pelo painel: o banco local está ligado ao número real, e
tentar enviar exigiria autorização (guardrails 7.6).

## Verificações executadas

| Verificação                      | Resultado                                     |
| -------------------------------- | --------------------------------------------- |
| Teste novo antes da remoção      | falha: 3 eventos gravados                     |
| Teste novo depois                | passa; `test:crm` 12 pass / 0 fail            |
| Lint e typecheck do CRM          | limpos                                        |
| `bun run format:check` e `check` | limpo; exit 0, 157 + 19 + 12 testes, 0 falhas |
| `OutboxMessage` no banco local   | 56 `DOMAIN_EVENT` → 0                         |

## Como reverter

Reverter o commit devolve as seis gravações. Os 56 eventos apagados estão no
backup `backups/pacec-juridico-20260922T155435Z.dump`.
