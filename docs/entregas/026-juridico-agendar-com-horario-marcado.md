# Entrega 026 — "Agendar consultoria" com horário já marcado

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [homologação do Jurídico](../juridico-homologation.md),
> [entrega 004](004-juridico-catalogo-servicos.md).

Status: corrigido e verificado por teste em 23/09/2026. **Pendente de
confirmação no WhatsApp**, que exige reiniciar o `dev:juridico` (a API não
recarrega `packages/*`).

Branch `fix/juridico-codigo-da-falha`.

## Como apareceu

Achado 5 da homologação, cenário 22. O cliente com reunião marcada pedia para
remarcar pelo WhatsApp e o robô mandava a lista inteira de serviços do
escritório. Ele escolhia um serviço, recebia os horários, escolhia um horário
— e só aí ouvia:

> Você já tem um horário marcado para qua., 23/09 16:30. Se precisar remarcar
> ou cancelar, responda por aqui que a equipe ajuda.

Quatro passos para chegar a uma resposta que já era conhecida no primeiro.

## O que mudou

A consulta ao agendamento vivo virou método (`agendamentoVivo`) e passou a ser
chamada **também** no início do fluxo, quando o cliente pede "Agendar
consultoria": havendo reunião futura, ele recebe o aviso na hora e nenhum
menu.

A trava dentro do `book` **continua**, e é ela que de fato impede reserva
dupla: roda sob o `pg_advisory_xact_lock` do escritório, o mesmo que o painel
usa, então duas reservas simultâneas nunca se cruzam. A verificação nova é de
conveniência, não de correção — por isso a de baixo não saiu.

## O que este trabalho ensinou sobre o próprio teste

A primeira versão do teste **passou com a correção desfeita**. O motivo: o
cenário já tinha gasto o limite de cinco recebimentos por minuto daquele
telefone, a mensagem extra foi descartada, e `lastDelivery` devolveu a
entrega anterior — que por acaso continha a frase esperada.

O teste agora envelhece os recebimentos antes, exige que `accept` não volte
`limited` e confere que **surgiu uma entrega nova** antes de olhar o
conteúdo. Com isso a mutação derruba três testes, como deve.

## Verificação executada

| O que                                           | Resultado                                   |
| ----------------------------------------------- | ------------------------------------------- |
| `packages/judicial-store/src/store.test.ts`     | 27 testes, 0 falhas                         |
| Mutação: listar serviços mesmo com horário vivo | 3 testes falham                             |
| Mutação, na primeira versão do teste            | **nenhum** teste falhava — defeito do teste |

## O que **não** foi feito

- **Remarcar pelo WhatsApp continua sendo trabalho da equipe.** O cliente é
  direcionado a falar com o escritório; não existe fluxo de remarcação
  automática, e criá-lo é decisão de produto, não correção.
- O achado 6 (cancelar reunião pelo painel não avisa o cliente) segue em
  aberto no roteiro, aguardando decisão do responsável.

## Como reverter

`git revert` do commit. O cliente volta a percorrer todo o funil para receber
a mesma resposta no fim.
