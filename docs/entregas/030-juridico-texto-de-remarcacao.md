# Entrega 030 — remarcar diz que remarcou

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 029](029-juridico-remarcar-e-cancelar.md),
> [homologação do Jurídico](../juridico-homologation.md).

Status: implementado e verificado por teste em 23/09/2026. **Pendente de
confirmação no WhatsApp**, que exige reiniciar o `dev:juridico`.

Branch `fix/juridico-codigo-da-falha`.

## O pedido

Achado 9. Ao confirmar a entrega 029 no WhatsApp, o responsável remarcou duas
vezes e perguntou se o sistema estava criando reuniões extras — "ficar
clicando no agendar, sempre permite agendar mais reuniões".

Não estava. A reunião `2ac963f7` foi criada às 18:44:23 e **movida** duas
vezes (25/09 08:00 → 25/09 17:00 → 28/09 08:00), com `updatedAt` 18:50:52,
duas linhas `WHATSAPP_APPOINTMENT_RESCHEDULED` na auditoria e **nenhuma** linha
nova em `Appointment`. A regra de uma reunião viva por conversa está em dois
pontos — no pedido de `AGENDAR` e dentro do `book`, sob o bloqueio do
escritório — e nunca foi violada nesse banco.

O que enganou foi o texto: remarcar reaproveitava
`formatJudicialAppointmentConfirmation` e respondia **"Agendamento
confirmado"**, idêntico à primeira marcação. Três mensagens iguais, nenhuma
forma de saber que era a mesma reunião.

## O que mudou

**Remarcar tem texto próprio.** `formatJudicialAppointmentConfirmation` ganhou
`remarcado`, e com ele responde "Reunião remarcada: _serviço_." e "Novo
horário: _dia e hora_.". O resto da mensagem continua igual — acesso/local e a
linha de REMARCAR/CANCELAR.

**A trava também vale para a lista de serviços antiga.** Tocar em
`judicial:service:<id>` com reunião viva oferecia os dez horários e só recusava
no fim, dentro do `book`. Agora para na hora, com o mesmo aviso do `AGENDAR` —
é o achado 5 aplicado ao caminho que faltava. Nenhuma reunião extra era criada
antes disso; o que mudou é o cliente saber disso antes de escolher.

## Verificação executada

| O que                                              | Resultado                                |
| -------------------------------------------------- | ---------------------------------------- |
| `packages/judicial-store/src/store.test.ts`        | 27 testes, 215 asserções, 0 falhas       |
| Mutação: remarcar voltar a dizer "Agendamento con" | 3 testes falham                          |
| Mutação: remover a trava do ramo `service`         | 3 testes falham                          |
| `bun run check`                                    | 23 tarefas, 0 falhas                     |
| Banco real                                         | 1 reunião, 2 remarcações, 0 linhas novas |

## O que **não** foi feito

- **O limite de cinco recebimentos por minuto continua respondendo silêncio**
  (achado 10). Foi ele que engoliu a primeira tentativa de escolher o novo
  horário, e a decisão do que fazer é do responsável.
- O painel não mudou.

## Como reverter

`git revert` do commit. Remarcar volta a dizer "Agendamento confirmado" e a
lista de serviços antiga volta a oferecer horários que a marcação recusaria.
