# Entrega 027 — envio cancelado no gráfico do Painel

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [homologação do Jurídico](../juridico-homologation.md),
> [entrega 020](020-juridico-painel-numeros-reais.md).

Status: corrigido e verificado por teste em 23/09/2026. **Pendente de
confirmação no Painel** — o Next recarrega a tela sozinho.

Branch `fix/juridico-codigo-da-falha`.

## Como apareceu

Achado 7 da homologação, cenário 24. Conferindo os indicadores do Painel
contra o banco, todos batiam menos um: o banco tinha

```
DELIVERED 36 | UNKNOWN 1 | CANCELED 1
```

e o gráfico mostrava 37 envios. O `CANCELED` não estava em nenhuma barra.

A lista de grupos cobria oito das nove situações da fila. A nona ficou de
fora quando escrevi o gráfico, na entrega 020 — é defeito meu.

## Por que importa

Cancelado não é falha nem entrega: é envio que o **próprio sistema impediu**.
Acontece quando o vínculo é revogado antes do envio (cenário 10) ou quando o
cliente deu opt-out. É exatamente o caso em que alguém da equipe pergunta
"por que o cliente não recebeu?" — e a resposta estava invisível.

## O que mudou

A lista de grupos e o tipo saíram da página para
`apps/juridico-web/src/lib/delivery-chart.ts`, com uma barra nova,
"Cancelados". O que garante que isso não volte não é a barra, é o teste:

```ts
for (const situacao of SITUACOES_DE_ENVIO)
  expect(agrupadas.filter((c) => c === situacao)).toHaveLength(1);
```

Toda situação da fila tem de estar em **exatamente um** grupo. Uma situação
nova que ninguém agrupar derruba o teste, em vez de sumir da tela.

## Verificação executada

| O que                                   | Resultado                      |
| --------------------------------------- | ------------------------------ |
| `apps/juridico-web/src/lib`             | 42 testes, 0 falhas            |
| Mutação: tirar `CANCELED` do gráfico    | os 2 testes novos falham       |
| `lint` e `typecheck` do painel          | limpos                         |
| Conferência contra o banco (cenário 24) | 36 / 1 / 1 somam os 38 da fila |

## O que **não** foi feito

- As **cores** do gráfico continuam as seis de antes; com seis barras, a
  paleta fecha exatamente. Uma barra a mais passaria a repetir cor.
- Nenhuma mudança nos números em si: a consulta de
  `packages/judicial-store/src/panel-metrics.ts` já devolvia `CANCELED`, só
  ninguém o desenhava.

## Como reverter

`git revert` do commit. O cancelado volta a sumir da tela.
