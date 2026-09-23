# Entrega 019 — a resposta digitada no painel volta a ser enviada

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`problemas-recorrentes.md`](../problemas-recorrentes.md) (item 14),
> [entrega 018](018-juridico-separacao-limpeza.md),
> [entrega 003](003-juridico-separacao-atendimento-whatsapp.md).

Status: implementado e verificado com a aplicação em execução em 22/09/2026,
**sem nenhum envio real**. Pendente de validação do responsável e de um teste
com o número real, que precisa de autorização.

Branch `fix/juridico-resposta-pelo-painel`, empilhado sobre
`feat/juridico-separacao-4-limpeza` (018). Merge em ordem: 014 a 018, esta.

## O defeito

`POST /conversations/:id/messages` gravava a mensagem como `QUEUED` e punha um
`WHATSAPP_SEND` na `OutboxMessage`, a fila do worker do **Contábil**, que não
roda no Jurídico. Ninguém consumia: a resposta ficava "na fila" para sempre e o
cliente nunca recebia. As respostas automáticas nunca dependeram disso — saem
por `judicial.deliveries` e pelo worker do Jurídico.

Evidências no item 14 de `docs/problemas-recorrentes.md` e na entrega 018.

## A correção

A resposta do painel passa a entrar na **mesma fila das respostas
automáticas**, como um tipo novo de entrega:

| Peça                                           | O que faz                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `011_panel_reply.sql`                          | tipo `PANEL_REPLY` e coluna `crm_message_id`, ligada à mensagem do painel; um índice único por mensagem |
| `panel-reply.ts` (`@pacec/judicial-store`)     | monta o SQL da entrega e o do "tentar de novo"                                                          |
| `conversations.service.ts` (`@pacec/crm`)      | grava mensagem e entrega **na mesma transação**                                                         |
| `messaging.ts` (`dispatchOne`)                 | ao enviar, atualiza a mensagem que já está na conversa em vez de abrir outra                            |
| `withTransaction` (`@pacec/juridico-database`) | passa o cliente da transação, para o SQL que não passa pelos repositórios                               |

Regras mantidas (guardrails 3.5): o CRM continua conferindo consentimento,
opt-out, janela de 24 horas e circuit breaker antes de aceitar; o worker
revalida opt-out e a janela no momento do envio. Para a resposta do painel, a
janela conta da **última mensagem recebida** daquele número, não da hora do
clique — fora dela, o envio exige template aprovado e fica `BLOCKED`.

**"Tentar de novo"** (`POST /messages/:id/retry`) passou a devolver a entrega à
fila. Só aceita falha confirmada (`FAILED`) ou bloqueio por template
(`BLOCKED`). Envio incerto (`UNKNOWN`) é recusado: pode ter chegado ao cliente,
e repeti-lo sozinho é proibido (guardrails 3.4).

## Verificações executadas

| Verificação                                       | Resultado                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `store.test.ts` (PostgreSQL em memória)           | entrega enviada, mensagem sai da fila, janela contada da última recebida  |
| `store.test.ts`: recusa do provedor               | mensagem vira falha com o código do provedor                              |
| `isolation.integration.test.ts` (PostgreSQL real) | envio cria a entrega `PANEL_REPLY` ligada à mensagem e **nada** na outbox |
| `isolation.integration.test.ts`: "tentar de novo" | devolve `FAILED` à fila; recusa `UNKNOWN`                                 |
| Mutação: CRM não grava a entrega                  | teste do CRM falha                                                        |
| Mutação: worker não atualiza a mensagem do painel | os dois testes do worker falham                                           |
| `bun run format:check` e `bun run check`          | limpos; 159 + 19 + 14 testes, 0 falhas                                    |
| Migration `011` no banco local                    | aplicada, com backup verificado antes (40 tabelas conferidas)             |
| Ponta a ponta com `dev:juridico` no ar            | ver abaixo                                                                |

### Ponta a ponta, sem envio real

Conexão fictícia apontando para `127.0.0.1:9` (recusa conexão), contato e
telefone fictícios, tudo criado e removido pelo ensaio:

1. `POST /conversations/:id/messages` → 201, mensagem `QUEUED`;
2. o worker pegou a entrega `PANEL_REPLY` no tique seguinte;
3. tentou enviar e registrou `judicial.delivery.failed` com
   `UAZAPI_NETWORK_ERROR`;
4. a mensagem do painel virou `FAILED` com esse código — **saiu da fila**, que
   é exatamente o que não acontecia antes.

Os dados sintéticos foram removidos e a remoção foi conferida (0 contatos, 0
conexões, 0 entregas, 0 mensagens do ensaio).

## O que **não** foi testado

- **Envio real**: nenhuma mensagem foi enviada a um número verdadeiro. O teste
  com o número do escritório depende de autorização do responsável
  (guardrails 7.6).
- Fora da janela de 24 horas com template aprovado: nenhum template está
  cadastrado.
- O painel no navegador: a verificação foi por HTTP.
- Envio incerto (`UNKNOWN`) aparece no painel como falha, e o "tentar de novo"
  o recusa. O reenvio com confirmação explícita é o do Jurídico
  (entrega 007), que continua valendo.

## Como reverter

Reverter os commits devolve o envio à outbox do Contábil — ou seja, o defeito.
A migration `011` é aditiva e pode ficar: a coluna e o tipo novos não atrapalham
o caminho antigo.

## Segunda trava: o consentimento que nunca era registrado

Descoberta ao tentar o teste com o número real: a API recusou com
`WHATSAPP_CONSENT_REQUIRED`. O CRM exige consentimento `GRANTED` antes de
qualquer envio humano, e o banco do Jurídico tinha **zero** registros —
nenhum ponto do código jurídico gravava consentimento. As respostas
automáticas nunca passaram por essa verificação, então a falta ficava
invisível.

A regra já estava escrita em `docs/uazapi.md`: "o primeiro contato iniciado
pelo próprio usuário registra um opt-in de `SERVICE`, com o identificador da
mensagem como evidência"; depois de um opt-out, só `INICIAR` ou um registro
administrativo reativam. O painel também já chamava
`POST /contacts/:id/whatsapp-opt-in` — rota que existia apenas no Contábil.

Implementado:

- **No recebimento** (`@pacec/judicial-store`): a mensagem do cliente registra
  o opt-in de `SERVICE`, origem `WHATSAPP_USER_INITIATED`, evidência
  `provider-message:<id>`. Uma vez só; mensagem seguinte não repete. O `SAIR`
  grava a revogação (`WHATSAPP_OPT_OUT`), e mensagem comum depois disso **não**
  reativa o contato (guardrails 3.4).
- **Registro pela equipe** (`@pacec/crm`, `POST /contacts/:id/whatsapp-opt-in`):
  exige origem, evidência e categorias, fica na auditoria como
  `WHATSAPP_OPT_IN_RECORDED` e reativa o contato. É a rota que o painel já
  chamava. Registro administrativo **não abre** a janela de 24 horas.

Testes: opt-in gravado uma única vez, revogação no `SAIR`, mensagem posterior
sem reativação. Mutação: sem o registro no recebimento, o teste falha.

**`INICIAR` não foi implementado no Jurídico**: a reativação é pela tela.

## A tela não acompanhava o envio

Relatado pelo responsável depois do teste com o número real: a resposta é
enviada, mas a conversa só mostra a novidade ao trocar de conversa e voltar.

Reproduzido no navegador (Playwright, painel em execução, conversa e contato
fictícios, nada enviado), com medição:

| Evento                                    | Antes | Depois |
| ----------------------------------------- | ----- | ------ |
| Mensagem recebida aparecer sozinha        | 10 s  | 5 s    |
| Texto enviado aparecer na conversa        | 0 s   | 0 s    |
| Status do enviado ("Na fila" → "Enviada") | 10 s  | 2 s    |

Nada estava quebrado: a tela se atualizava a cada 10 segundos, e trocar de
conversa força uma busca imediata — daí a impressão de que só assim
funcionava.

`apps/juridico-web/src/lib/conversation-refresh.ts` decide o ritmo: 2 segundos
enquanto houver mensagem "Na fila", 5 segundos no resto do tempo. A tela
também se atualiza ao voltar para a aba, em vez de esperar o próximo ciclo.
Dois testes cobrem a regra do ritmo.

O Playwright não sobe sob o Bun nesta máquina; o ensaio rodou com
`node --import tsx`, como o worker.
