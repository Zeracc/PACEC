# Entrega 007 — reprocessar consulta e reenviar mensagem pelo painel

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`docs/juridico-runtime.md`](../juridico-runtime.md),
> [`docs/entregas/006-juridico-intimacao-processo.md`](006-juridico-intimacao-processo.md).

Produto afetado: **Jurídico**. Nenhuma migration, nenhuma tabela nova,
nenhuma tela nova.

## Pedido

Duas lacunas apontadas pelo responsável depois da medição de concorrência:

1. O Jurídico não tinha reprocessamento pelo painel. Consulta em `FAILED` só
   voltava com um clique novo em **Consultar** (criando outra linha no
   histórico) e entrega `BLOCKED`/`UNKNOWN`/`FAILED` não tinha botão nenhum —
   o Contábil/CRM já tinha `outbox/:id/retry` e `messages/:id/retry`.
2. Pedir consulta de um processo que já tem consulta em andamento devolvia
   "Registro ou consulta já existente.", uma frase de banco de dados para uma
   situação normal.

## O que mudou

| Onde                                           | Mudança                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/judicial-store/src/index.ts`         | `retryQuery`: devolve a **mesma** consulta `FAILED` à fila (`PENDING`, `attempts=0`, sem `error_code`). Revalida concessão e recusa se o processo já tem consulta na fila. Auditoria `QUERY_RETRIED`                                                                                                                              |
| `packages/judicial-store/src/messaging.ts`     | `retryDelivery`: `BLOCKED`/`FAILED`/`UNKNOWN` voltam para `PENDING`, limpando `provider_message_id` (status atrasado do provedor não mexe mais na entrega). `UNKNOWN` exige `confirmUncertain`. Aviso de intimação não volta se já existe outro aviso vivo. Auditoria `WHATSAPP_REQUEUED`. `listDeliveries` passa a trazer `kind` |
| `packages/judicial-store/src/messaging.ts`     | A mensagem da conversa do painel (`Message.clientMessageId = delivery.id`) é **atualizada** quando o reenvio dá certo, em vez de ficar como falha para sempre                                                                                                                                                                     |
| `apps/juridico-api/src/judicial.controller.ts` | `POST /judicial/queries/:id/retry` e `POST /judicial/deliveries/:id/retry` (Swagger, papéis `OWNER`/`ADMIN`/`MANAGER`)                                                                                                                                                                                                            |
| `apps/juridico-api/src/error.filter.ts`        | Conflitos com instrução em vez de frase genérica; `QUERY_NOT_FOUND`/`DELIVERY_NOT_FOUND` viram 404                                                                                                                                                                                                                                |
| `apps/juridico-web/src/lib/deliveries.ts`      | Regra de reenvio por estado e rótulo por tipo de entrega                                                                                                                                                                                                                                                                          |
| `apps/juridico-web` (Processos e detalhe)      | **Tentar novamente** na consulta que falhou; **Reenviar** (com segundo clique para envio incerto) em Respostas pelo WhatsApp; conflito de consulta aparece como aviso, não como erro                                                                                                                                              |

O reenvio só troca o estado. Quem revalida concessão, telefone, opt-out e
janela de 24 horas continua sendo o worker, imediatamente antes de enviar —
uma mensagem devolvida à fila para um vínculo revogado é cancelada, não
enviada.

## Regras preservadas

- `UNKNOWN` nunca é repetido sozinho (guardrails 3.4): o reenvio é manual,
  pede confirmação explícita e fica na auditoria com o autor.
- `CANCELED` não tem reenvio: vem de revogação de acesso ou opt-out.
- Consulta `CANCELED` não é reprocessada; só `FAILED`.
- Um aviso vivo por intimação e contato continua valendo — reenviar um aviso
  bloqueado é recusado se o advogado já aprovou outro.
- Nenhuma consulta nova é criada no reprocessamento: a chave idempotente
  original continua respondendo pela mesma linha.

## Verificações executadas

| Verificação                     | Resultado                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `bun run lint`                  | 21/21                                                                                              |
| `bun run typecheck`             | 21/21                                                                                              |
| `bun run test:juridico`         | 122 testes + 5 da API, 0 falhas                                                                    |
| `bun run juridico:concorrencia` | 18 verificações aprovadas em PostgreSQL real (era 14)                                              |
| Prettier nos arquivos alterados | Sem apontamento (`format:check` do repositório segue falhando por CRLF, registrado na entrega 005) |

Testes novos:

| Arquivo                                             | Cobre                                                                                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/judicial-store/src/store.test.ts` (3)     | consulta falhada volta sem duplicar e a chave idempotente continua valendo; recusa com consulta em andamento e com acesso revogado; bloqueada volta à fila, envio incerto exige confirmação, uma mensagem só na conversa |
| `apps/juridico-web/src/lib/deliveries.test.ts` (2)  | quais estados permitem reenvio e qual exige confirmação                                                                                                                                                                  |
| `apps/juridico-api/src/http.test.ts`                | as duas rotas registradas, protegidas por sessão e pela proteção contra CSRF                                                                                                                                             |
| `packages/judicial-store/src/teste-concorrencia.ts` | reprocessar e reenviar clicados em duplicidade: uma volta à fila só, um envio só, sem duplicar a conversa                                                                                                                |

## O que NÃO foi testado

- Reprocessamento **no navegador com sessão**: as telas compilam; sem
  credenciais do painel.
- Reenvio com **envio real** ao WhatsApp: nenhuma mensagem foi enviada nesta
  entrega.
- Reenvio de aviso `BLOCKED` **com template aprovado**: a conexão ativa segue
  sem `metaJudicialTemplateName` (pendência da entrega 006).

## Reversão

Remover os dois endpoints e os botões. `retryQuery`/`retryDelivery` só mudam
estado de linhas existentes; não há dado novo a desfazer.
