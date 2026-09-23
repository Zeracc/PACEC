# Entrega 024 — código do provedor na falha de envio

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [homologação do Jurídico](../juridico-homologation.md),
> [entrega 019](019-juridico-resposta-pelo-painel.md).

Status: corrigido e verificado por teste em 23/09/2026. **Pendente de
confirmação no painel**, que exige reiniciar o `dev:juridico` (a API não
recarrega `packages/*`).

Branch `fix/juridico-codigo-da-falha`, sobre `fix/juridico-ocr-na-pilha`.

## Como apareceu

Achado 1 da homologação, cenário 16. Um webhook sintético assinado, de um
telefone fictício com DDD inexistente, criou contato e conversa; o menu
automático foi enviado, **a Meta aceitou** e devolveu o `wamid`; três segundos
depois ela reportou falha pelo webhook de status, que chegou pelo túnel.

A entrega virou `FAILED` e a mensagem do painel também — mas com
`failure_code` **nulo** nas duas. O atendente via "Falha no envio" e nada
mais.

Isso importa porque cada causa pede uma ação diferente: número inexistente
(corrigir cadastro), janela de 24 horas vencida (usar template), conta
bloqueada (falar com a Meta), token expirado (gerar outro). Sem o código, as
quatro são a mesma tela.

## Causa

O código vinha da Meta e **já era lido**:

```ts
// packages/whatsapp/src/meta-cloud.provider.ts
failureCode: status.errors?.[0] ? String(status.errors[0].code) : undefined,
```

A camada do Jurídico o descartava ao repassar o status:

```ts
// packages/judicial-whatsapp/src/index.ts
await store.updateDeliveryStatus(org, instance, providerMessageId, status);
```

E `updateDeliveryStatus` não tinha parâmetro para ele: gravava o status e
nunca tocava em `failure_code`. Nenhum dos dois lugares perdia o dado por
falta de coluna — `judicial.deliveries.failure_code` e `"Message"."failureCode"`
existem e já eram preenchidos pelo caminho de falha **no envio**. Só o
caminho de falha **reportada depois** ficava sem.

## O que mudou

- `updateDeliveryStatus` recebe `failureCode` opcional e o grava nos dois
  lugares, **somente quando o status é FAILED**: um `SENT` posterior não
  apaga o motivo de uma falha anterior, e sucesso nenhum inventa código.
- `acceptJudicialMetaEvent` repassa `event.failureCode`.

Duas linhas de comportamento, nenhuma migration: as colunas já existiam.

## Verificação executada

| O que                                            | Resultado                                                             |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| `packages/judicial-whatsapp/src/webhook.test.ts` | 7 testes; o payload agora traz um `status: failed` com `errors`       |
| `packages/judicial-store/src/store.test.ts`      | 27 testes; a falha reportada guarda o código na entrega e na mensagem |
| Mutação: parar de repassar `event.failureCode`   | o teste do webhook falha                                              |
| Mutação: não gravar `failure_code` na entrega    | 3 testes do store falham                                              |
| `bun run check`                                  | ver tabela do commit                                                  |

## O que **não** foi feito

- **Não foi conferido no painel ainda.** A API não recarrega `packages/*`:
  só depois de reiniciar o `dev:juridico` e repetir o cenário 16 é que o
  código aparece na tela.
- Os achados 2 (formulário exige o token a cada alteração) e 3 ("Tentar
  novamente" em mensagem que não aceita reenvio) continuam **em aberto**, no
  roteiro de homologação.
- O caminho da Uazapi não foi exercitado; ele usa o mesmo
  `updateDeliveryStatus` e passa a carregar o código pela mesma porta, mas
  sem instância Uazapi ativa não há como provar aqui.

## Como reverter

`git revert` do commit. A falha volta a aparecer sem causa.
