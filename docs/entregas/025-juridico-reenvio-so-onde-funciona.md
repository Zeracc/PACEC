# Entrega 025 — "Tentar novamente" só onde o reenvio funciona

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [homologação do Jurídico](../juridico-homologation.md),
> [entrega 019](019-juridico-resposta-pelo-painel.md).

Status: corrigido e verificado por teste em 23/09/2026. **Pendente de
confirmação no painel** — o Next recarrega a tela sozinho, não precisa
reiniciar.

Branch `fix/juridico-codigo-da-falha`, junto com a entrega 024.

## Como apareceu

Achado 3 da homologação, cenário 16. A conversa sintética mostrou a resposta
automática com falha e um link **Tentar novamente**. O clique devolveu:

```
Failed message is not available for retry.
```

A recusa está certa. A fila do Jurídico só reenfileira resposta **digitada por
pessoa** — `panelReplyRetry` filtra `kind='PANEL_REPLY'`, e a resposta
automática do menu é `kind='REPLY'`. Reenviar automática pelo painel seria
outro fluxo, não este.

O defeito é a tela oferecer uma ação que nunca funciona, e o usuário
descobrir isso por um erro em inglês.

## O que mudou

A regra virou função testável, em `apps/juridico-web/src/lib/message-retry.ts`:

```ts
export function podeReenviarMensagem(message) {
  return (
    message.direction === 'OUTBOUND' &&
    message.status === 'FAILED' &&
    Boolean(message.createdByUser)
  );
}
```

`createdByUser` é o que distingue as duas: a resposta do painel guarda quem
escreveu, a automática não. O dado já vinha da API
(`packages/juridico-database/src/repositories.ts`, o `include` da conversa) e
já estava no tipo do painel — só não era usado.

A tela passou a chamar a função no lugar da condição solta
`message.direction === 'OUTBOUND'`.

## Verificação executada

| O que                                             | Resultado                            |
| ------------------------------------------------- | ------------------------------------ |
| `apps/juridico-web/src/lib` (inclui o teste novo) | 40 testes, 0 falhas                  |
| Mutação: ignorar `createdByUser`                  | o teste da resposta automática falha |
| `typecheck` do painel                             | limpo                                |

## O que **não** foi feito

- **A fiação na tela não tem teste**: o projeto não tem teste de componente,
  só das funções em `src/lib`. O que garante a ligação é o typecheck e o
  olho no painel.
- **As mensagens de erro da API continuam em inglês.** São cerca de quarenta
  strings em `packages/crm`, num estilo consistente do pacote; traduzir uma
  só deixaria o resto pior. Vale decidir de uma vez, num trabalho próprio.
- O cenário 16 ainda não fecha sozinho com isto: falta provar que o reenvio
  **funciona** numa resposta do painel que falhou. Basta responder pelo
  painel a um contato que não recebe — aí o link aparece e deve devolver a
  entrega à fila.

## Como reverter

`git revert` do commit. O link volta a aparecer em toda mensagem que falhou.
