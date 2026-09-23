# Entrega 029 — REMARCAR e CANCELAR pelo WhatsApp

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 004](004-juridico-catalogo-servicos.md),
> [entrega 028](028-juridico-aviso-de-cancelamento.md).

Status: implementado e verificado por teste em 23/09/2026. **Pendente de
confirmação no WhatsApp**, que exige reiniciar o `dev:juridico`.

Branch `fix/juridico-codigo-da-falha`.

## O pedido

Achado 8 da homologação. A confirmação de agendamento mandava o cliente
responder `REMARCAR` ou `CANCELAR`, e nenhuma das duas palavras existia: as
duas caíam em `help` e devolviam o menu. A entrega 028 tirou a promessa do
texto; esta cumpre a promessa.

O responsável escolheu **autoatendimento completo**: o cliente resolve
sozinho, sem esperar alguém do escritório.

## Como ficou

| O cliente digita                | O que acontece                                                      |
| ------------------------------- | ------------------------------------------------------------------- |
| `REMARCAR`                      | recebe a lista de horários livres do **mesmo serviço** e escolhe um |
| `CANCELAR`                      | a reunião é desmarcada, o horário volta a ficar livre               |
| qualquer um sem reunião marcada | "Você não tem reunião marcada. Para marcar uma, responda AGENDAR."  |

`CANCELAR MENSAGENS` continua sendo opt-out, e `CANCELAR` sozinho desmarca a
reunião. O que separa as duas é a **ordem das regras** no interpretador: a de
opt-out roda antes.

## Decisões dentro da implementação

**Remarcar move a reunião, não cria outra.** O horário escolhido viaja no id
da opção (`judicial:reslot:<reunião>:<epoch>`), então é a reunião existente que
muda de data — o teste confere que continua existindo **uma**.

**Tudo é revalidado na escolha.** Expediente, antecedência mínima do serviço e
conflito com outra reunião são conferidos de novo no momento de mover, sob o
mesmo `pg_advisory_xact_lock` do escritório que o painel usa. O cliente pode
responder um menu velho, e o horário pode ter sido tomado nesse intervalo.

**A conversa entra na condição do UPDATE.** Um id de reunião de outra conversa
não move nada, mesmo que alguém o fabrique.

**A equipe é avisada nos dois casos**, com notificação e registro em
`judicial.audit` (`WHATSAPP_APPOINTMENT_RESCHEDULED`,
`WHATSAPP_APPOINTMENT_CANCELED`). Quem cancelou foi o cliente; quem precisa
saber é o escritório.

## O que a mutação ensinou

Eu tinha escrito um filtro para tirar o horário atual da lista oferecida.
Removê-lo **não derrubou teste nenhum** — porque `availableSlots` já desconta
as reuniões marcadas, inclusive a do próprio cliente. Era código morto com um
comentário que dava a entender o contrário. Saiu; a asserção ficou, agora
documentando de onde a garantia vem.

## Verificação executada

| O que                                        | Resultado                          |
| -------------------------------------------- | ---------------------------------- |
| `packages/judicial-store/src/store.test.ts`  | 27 testes, 211 asserções, 0 falhas |
| Mutação: remover `REMARCAR` do interpretador | 3 testes falham                    |
| Mutação: remarcar não mover a reunião        | 3 testes falham                    |
| Mutação: cancelar não cancelar               | 3 testes falham                    |
| Mutação: remover o filtro redundante         | **nada falha** — era código morto  |
| `bun run check`                              | 23 tarefas, 206 testes, 0 falhas   |

## O que **não** foi feito

- **Não há confirmação antes de cancelar.** `CANCELAR` desmarca direto. Se o
  escritório preferir um "tem certeza?", é decisão de produto.
- **Remarcar não troca de serviço**: oferece horários do mesmo atendimento.
  Para trocar, o cliente cancela e agenda de novo.
- **O painel não ganhou nada**: quem cancela ou remarca por lá segue pelo
  fluxo da entrega 028.

## Como reverter

`git revert` do commit. As duas palavras voltam a cair no menu — e aí vale
reverter também a 028, senão o texto volta a prometer o que não existe.
