# Automação WhatsApp e agenda do MVP

Este documento descreve o comportamento implementado na branch
`feat/whatsapp-reliability-automation`. Ele serve como referência operacional e
como contexto para outros agentes.

Ele descreve regras da automação, não a sequência de infraestrutura. Para
subir, atualizar, diagnosticar ou parar Docker e Tunnel, use somente o
[runbook operacional canônico](operations-runbook.md).

## Arquitetura atual

```text
Uazapi webhook público /api/webhooks/whatsapp/uazapi/:instanceId/:secret
  -> Nginx encaminha à rota interna /webhooks/whatsapp/uazapi/:instanceId/:secret
  -> API valida e normaliza
  -> ProcessedWebhookEvent (fila durável)
  -> processador ordenado por instância + contato
  -> conversa / lead / qualificação / agenda
  -> Message + OutboxMessage na mesma transação
  -> worker resolve a instância e descriptografa seu token
  -> Uazapi /send/text ou /send/menu
```

O `202 Accepted` do webhook significa que o evento foi persistido, não que o
fluxo comercial já terminou. Eventos recebidos sobrevivem a reinícios da API,
locks abandonados são recuperados após cinco minutos e mensagens do mesmo
contato são processadas na ordem de chegada.

O worker não usa mais uma chamada HTTP específica espalhada no código. Texto e
menu interativo passam pelo contrato `WhatsAppProvider`. Para Uazapi, o token
criptografado de `WhatsAppInstance` tem prioridade; `UAZAPI_TOKEN` continua
apenas como fallback de transição.

## Seleção de serviço

A primeira resposta automática é um menu:

- até três serviços: botões;
- quatro ou mais: lista;
- sempre há fallback por número ou nome digitado.

O identificador clicado tem o formato `service:<uuid>`. O UUID nunca é mostrado
como regra de negócio e evita depender do texto visível do botão.

Cada serviço possui:

- `qualificationFields`: roteiro ordenado de perguntas;
- `requiresMeeting`: exige ou não reunião;
- `meetingDurationMinutes`: duração;
- `meetingLeadTimeHours`: antecedência mínima.

O roteiro é copiado para `Conversation.automationContext` no momento da escolha.
Assim, editar um serviço no painel não altera uma conversa que já está em
andamento. Um lead ativo só é reaproveitado quando contato e serviço coincidem.

Campos suportados no MVP:

```text
activity
cityState
monthlyRevenue
partners
hasEmployees
deadline
notes
```

## Agendamento

Quando `requiresMeeting=true`, a confirmação da qualificação muda a conversa
para `AWAITING_MEETING_SLOT`. A API:

1. lê o fuso e `businessHours` da organização;
2. gera os seis primeiros horários elegíveis em intervalos de 30 minutos;
3. exclui reuniões já reservadas;
4. salva exatamente os horários apresentados;
5. envia uma lista clicável pelo WhatsApp.

O contato pode clicar ou responder `1`, `2`, etc. A reserva adquire um advisory
lock por organização e repete a validação de expediente e sobreposição dentro
da transação. Se outra reserva vencer a corrida, novas opções são apresentadas.

Ao reservar:

- cria `Appointment`;
- muda a conversa para `MEETING_SCHEDULED`;
- registra histórico e evento de domínio;
- notifica a equipe;
- agenda lembretes de 24 horas e 1 hora, quando ainda houver tempo;
- mostra a reunião na tela **Agenda** e no detalhe do lead.

Cancelar, concluir ou marcar não comparecimento é auditado. Essas ações cancelam
os lembretes ainda pendentes e encaminham a conversa para acompanhamento humano.

Depois da reserva, `REMARCAR` oferece novos horários sem liberar a reserva atual
antes da confirmação, e `CANCELAR` encerra a reunião. Dúvidas tributárias,
societárias ou contábeis geram alerta para avaliação profissional em vez de uma
resposta automática. Um pedido de atendente pausa a automação e registra o
handoff humano.

O provider de agenda implementado é local e mantém o PostgreSQL como fonte de
verdade. Configure, quando aplicável:

```dotenv
CALENDAR_PROVIDER=local
CALENDAR_MEETING_URL=https://meet.example.com/sala-do-escritorio
CALENDAR_MEETING_LOCATION=Videoconferência
```

## Follow-ups

Uma sequência ativa é iniciada automaticamente quando um lead sem reunião
obrigatória termina a qualificação. `eligibleStages`, quando preenchido, limita
as etapas do funil elegíveis.

O ciclo confiável é:

```text
PENDING -> PROCESSING -> QUEUED -> SENT
                         \-> FAILED
```

`SENT` só é gravado depois que o provedor aceita a mensagem. Apenas nesse ponto
a próxima etapa da sequência é criada. Jobs e itens de outbox abandonados em
`PROCESSING` são recuperados após cinco minutos. Fora do expediente, o job volta
para `PENDING` no próximo início de atendimento da organização.

Uma resposta do contato cancela follow-ups de nutrição, mas preserva lembretes
de reunião. Opt-out, pausa explícita e encerramentos cancelam as automações
aplicáveis.

## Bancos e migrações

Docker continua sendo a opção local para os bancos de desenvolvimento e teste
do Compose base, sem piloto Uazapi:

```bash
bun run db:up
bun run db:deploy
bun run db:test:deploy
```

As migrações novas são:

```text
20260730010000_durable_webhook_processing
20260730020000_interactive_whatsapp
20260730030000_service_workflows
20260730040000_appointments
20260730050000_reliable_followups
```

Em staging/produção, aplique `prisma migrate deploy` por meio de
`bun run db:deploy`; não execute `migrate dev` nem hospede o banco de produção no
Compose local.

Esses comandos não iniciam o banco isolado `pacec-pilot`. No piloto, não rode
`bun run db:deploy` ou `pilot:configure` no host: `start-pilot.ps1` aplica a
migração pelo container correto e `-Initialize` provisiona a primeira execução.
O Quick Tunnel e o Tunnel nomeado também devem ser iniciados pelos comandos do
runbook.

## Variáveis relevantes

API:

```dotenv
WHATSAPP_PROVIDER=uazapi
UAZAPI_BASE_URL=https://sua-instancia.uazapi.com
UAZAPI_TOKEN=token-fallback
UAZAPI_INSTANCE_ID=identificador-externo
UAZAPI_WEBHOOK_SECRET=segredo-local-do-webhook
ENCRYPTION_KEY=chave-base64-de-32-bytes
```

Worker:

```dotenv
WHATSAPP_PROVIDER=uazapi
UAZAPI_BASE_URL=https://sua-instancia.uazapi.com
ENCRYPTION_KEY=a-mesma-chave-usada-para-criptografar-a-instancia
UAZAPI_TOKEN=token-fallback-opcional
```

O token por instância deve estar criptografado no banco. Nenhuma dessas
variáveis pode usar prefixo `NEXT_PUBLIC_`.

R2 continua opcional para texto, botões, webhook, qualificação e agenda. Ele é
necessário quando `STORAGE_PROVIDER=r2` e o fluxo precisa persistir mídias.

## Verificação

Antes de homologar:

```bash
bun run db:test:deploy
bun run test:whatsapp
bun run test:commercial
bun run test:worker
bun test packages/scheduling/src/index.test.ts
bun run typecheck
bun run build
```

O aviso de depreciação emitido atualmente por `pg` durante algumas transações
vem da combinação Prisma adapter/driver e não representa falha de teste. Deve
ser acompanhado em atualização de dependências.

## Fronteiras futuras

`CalendarProvider` e `PaymentProvider`, em `@pacec/contracts`, definem as
fronteiras para Google/Microsoft Calendar e gateway de pagamento. Não existe
adapter ativo no MVP:

- a agenda interna funciona sem calendário externo;
- nenhum checkout é criado;
- pagamento não bloqueia nem altera a qualificação atual;
- integrações futuras devem usar idempotency keys e eventos de domínio, sem
  adicionar chamadas de fornecedor dentro do motor de qualificação.
