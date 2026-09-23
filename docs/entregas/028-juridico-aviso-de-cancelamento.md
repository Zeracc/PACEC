# Entrega 028 — aviso ao cliente quando a reunião é cancelada

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [homologação do Jurídico](../juridico-homologation.md),
> [entrega 004](004-juridico-catalogo-servicos.md).

Status: implementado e verificado por teste em 23/09/2026. **Pendente de
confirmação no painel**, que exige reiniciar o `dev:juridico`.

Branch `fix/juridico-codigo-da-falha`.

## O pedido

Achado 6 da homologação, cenário 23. Marcar e remarcar pelo painel enviavam
confirmação ao cliente; **cancelar não enviava nada**. Quem não é avisado
aparece para uma reunião que não existe mais. O responsável decidiu, em
23/09/2026, que o cancelamento passa a avisar.

Concluir continua sem aviso: a reunião aconteceu, não há o que informar.

## O que mudou

`enqueueConfirmation` ganhou o tipo `canceled` e passou a ser chamado no fim
de `cancel`, dentro da mesma transação do resto — auditoria, histórico do lead
e transição da conversa. Ou tudo é gravado, ou nada é, e o cliente nunca
recebe aviso de um cancelamento que não se completou.

O texto:

> Sua reunião de _dia e hora_ foi cancelada. Se quiser marcar outro horário,
> responda por aqui que a equipe do escritório ajuda.

## Um achado que apareceu no caminho

O texto das outras duas confirmações terminava assim:

> Caso queira remarcar ou cancelar, responda REMARCAR ou CANCELAR.

**Nenhuma das duas palavras existe** em `parseJudicialCommand`. As duas caem
em `help`, que devolve o menu — e era isso que estava por trás do sintoma
relatado no cenário 22, do cliente ser jogado de volta na lista de serviços ao
tentar remarcar. `CANCELAR` sozinho também não é opt-out: a regra é `SAIR`,
`PARAR` ou `CANCELAR MENSAGENS`.

Os textos agora dizem para responder ali que a equipe ajuda, que é o que de
fato acontece. Está no roteiro como achado 8.

## Verificação executada

| O que                                  | Resultado                                      |
| -------------------------------------- | ---------------------------------------------- |
| `packages/crm/src` (PostgreSQL real)   | 15 testes, 0 falhas                            |
| Mutação: voltar a cancelar em silêncio | o teste de confirmação falha                   |
| Asserção nova                          | nenhum texto promete `REMARCAR` nem `CANCELAR` |

## O que **não** foi feito

- **Os comandos `REMARCAR` e `CANCELAR` não foram criados.** Hoje remarcar e
  cancelar pelo WhatsApp é trabalho da equipe, e o texto passou a dizer isso.
  Criar o fluxo automático é decisão de produto.
- **Concluir continua sem aviso**, por decisão explícita.
- O cancelamento feito pelo próprio cliente não existe, então não há caminho
  em que ele receba aviso de algo que ele mesmo fez.

## Como reverter

`git revert` do commit. O cancelamento volta a ser silencioso e os textos
voltam a prometer comandos inexistentes.
