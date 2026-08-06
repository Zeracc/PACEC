# Agendamento comercial e handoff humano

## O que já existia

O PACEC já recebia webhooks idempotentes da Uazapi, persistia conversas,
mensagens, leads e histórico de funil, executava respostas pela outbox e
possuía uma agenda local com geração de horários por expediente. A reserva já
usava lock transacional por organização e verificava sobreposição, e o worker
já preparava lembretes antes da reunião.

O fluxo de serviços com `requiresMeeting=false` encerrava a qualificação com
handoff humano. Serviços com `requiresMeeting=true` já ofereciam horários, mas
não havia registro estruturado de dúvidas profissionais, sincronização por um
`CalendarProvider`, reagendamento, etapa de reunião realizada ou todas as
informações reunidas na tela do lead.

## O que foi alterado

- A abertura de empresa usa como dados mínimos nome, cidade/UF, atividade,
  quantidade de sócios e faturamento estimado. O serviço desejado é a seleção
  que cria/vincula o lead.
- Ao confirmar os dados, o lead passa para **Aguardando agendamento**, recebe
  horários clicáveis e pode reservar sem atendimento humano.
- Perguntas sobre CNAE, regime tributário, pró-labore, lucros, endereço,
  tributação e estrutura societária não recebem resposta técnica. Elas geram
  um `LeadAlert` de avaliação profissional, histórico e notificação interna.
- A reserva cria um evento pelo contrato `CalendarProvider`. O provider local
  é o padrão de demonstração e grava um identificador idempotente `local:*`,
  link/local configurado e responsável quando houver owner do lead ou gestor
  ativo.
- Criação e reagendamento verificam expediente, antecedência e conflito sob
  lock transacional. Reagendamento atualiza o evento local, recria lembretes e
  envia confirmação pelo WhatsApp. Cancelamento sincroniza o provider e cancela
  lembretes pendentes.
- Depois da reserva, a conversa continua ativa. Mensagens comuns repetem a data
  e o acesso da reunião; `REMARCAR` oferece novos horários sem liberar a reserva
  atual antes da confirmação; `CANCELAR` cancela a reunião; dúvidas geram alerta
  interno; e pedidos de atendente pausam a automação para o handoff humano.
- Os lembretes automáticos são enviados 24 horas e 1 hora antes da reunião.
- A conclusão da reunião move o lead para **Reunião realizada** e registra o
  histórico. As etapas seguintes permanecem humanas: proposta, pagamento,
  documentos, abertura, conclusão ou perda.
- O detalhe do lead exibe qualificação, alertas, histórico de mensagens,
  reunião, responsável, acesso/local, histórico de mudanças e ações para
  reagendar, concluir reunião, marcar não comparecimento, enviar proposta,
  aguardar pagamento, iniciar o processo, solicitar documentos ou marcar como
  perdido.

## Configuração da agenda

O expediente e o fuso são persistidos em `Organization.businessHours` e
`Organization.timezone`. O expediente usa chaves em inglês e horários locais:

```json
{
  "monday": ["08:00", "18:00"],
  "tuesday": ["08:00", "18:00"],
  "wednesday": ["08:00", "18:00"],
  "thursday": ["08:00", "18:00"],
  "friday": ["08:00", "18:00"]
}
```

Configure o provider local no `.env`:

```dotenv
CALENDAR_PROVIDER=local
CALENDAR_MEETING_URL=https://meet.example.com/sala-do-escritorio
CALENDAR_MEETING_LOCATION=Videoconferência
```

`CALENDAR_MEETING_URL` é opcional. Sem URL, o painel e a confirmação usam
`CALENDAR_MEETING_LOCATION`; sem ambos, o provider informa que o local será
definido pelo escritório. Duração e antecedência mínima são configuradas no
serviço pelos campos `meetingDurationMinutes` e `meetingLeadTimeHours`.

Uma integração futura com Google Calendar ou Microsoft Outlook deve
implementar `CalendarProvider.createEvent`, `updateEvent` e `cancelEvent`,
preservando a reserva no PostgreSQL como fonte de verdade.

## Como testar ponta a ponta

1. Aplique as migrações e configure o piloto:

   ```powershell
   bun run db:deploy
   bun run pilot:configure
   ```

2. Confirme que API e worker usam a Uazapi real:

   ```powershell
   docker exec pacec-pilot-api-1 sh -lc 'echo $WHATSAPP_PROVIDER'
   docker exec pacec-pilot-worker-1 sh -lc 'echo $WHATSAPP_PROVIDER'
   bun --env-file=.env scripts/check-uazapi-status.ts
   ```

   Os dois containers devem mostrar `uazapi`, e o status deve indicar
   `ready: true`.

3. No WhatsApp, envie uma mensagem nova, escolha **Abertura de empresa** e
   informe nome, cidade/UF, atividade, sócios e faturamento.
4. Durante a coleta, pergunte por exemplo “Qual CNAE e regime tributário devo
   escolher?”. O bot deve registrar a dúvida, recusar orientação antecipada e
   manter a qualificação ativa.
5. Confirme o resumo, escolha um horário e aguarde a confirmação com data e
   acesso/local.
6. No painel, abra o lead e confirme: etapa **Reunião agendada**, respostas,
   alerta, mensagens, reunião, responsável e lembretes.
7. Use **Reagendar** e confirme a nova mensagem no WhatsApp. Depois use
   **Reunião realizada** e confira a etapa correspondente.
8. Crie a proposta, use **Enviar WhatsApp** e registre **Aguardar pagamento**
   ou **Pagamento confirmado**. Depois inicie o processo e solicite os
   documentos.

## Testes automatizados

```powershell
bun run db:test:deploy
bun run --filter @pacec/scheduling test
bun run --filter @pacec/api test:commercial
bun run typecheck
```

Os testes cobrem o provider local, criação/atualização/cancelamento do evento,
registro seguro da dúvida, transição de funil, reserva, conflito, reagendamento,
conclusão e cancelamento.

## Bloqueios externos

Não há credencial nem adapter de Google Calendar ou Microsoft Outlook neste
repositório. Portanto, a demonstração usa o provider local e o PostgreSQL como
fonte de verdade. Uma URL fixa de videoconferência pode ser configurada, mas a
criação de salas exclusivas depende de uma integração externa futura.

A entrega real das confirmações também depende de instância Uazapi conectada,
worker com `WHATSAPP_PROVIDER=uazapi`, consentimento válido e janela de
atendimento aberta conforme as proteções existentes.

Na validação do piloto em 06/08/2026, foi identificada uma divergência entre a
credencial válida persistida e a credencial carregada pelos containers. Use o
script único `scripts/rotate-pilot-uazapi.ps1`, documentado em
`docs/pilot-environment.md`, para sincronizar banco e containers e exigir
`ready: true`. O fluxo também recupera automaticamente, na próxima mensagem,
leads qualificados que tenham ficado no handoff legado `LEAD_QUALIFIED` antes
de o serviço passar a exigir reunião.
