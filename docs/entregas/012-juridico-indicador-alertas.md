# Entrega 012 — quantidade de alertas não lidos no menu

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`005-juridico-intimacoes-djen.md`](005-juridico-intimacoes-djen.md).

Status: implementado e verificado por teste, build e renderização do menu.
**Aguarda a validação do responsável no painel** antes do merge em `main`.
Sem migration, sem rota nova na API, nenhuma mensagem enviada.

Produto afetado: **Jurídico**, só `apps/juridico-web` e documentação. Branch
`feat/juridico-alertas-indicador`, a partir de
`feat/juridico-processo-leads-icones` (`877b56f`), que ainda não estava em
`main` e é o que roda no painel do responsável.

## Pedido

Não dá para saber se chegou um alerta (por exemplo, intimação nova do DJEN)
sem abrir **Alertas**. Colocar um símbolo de notificação.

## Desenho

- O sino de **Alertas** no menu lateral mostra, num selo vermelho no canto do
  ícone, quantos alertas do usuário ainda não foram lidos. Acima de 9 mostra
  **9+**. Sem alerta não lido, não há selo. Com o menu recolhido o selo
  continua no ícone.
- A contagem vem de `GET /notifications`, a mesma lista da tela Alertas
  (`@pacec/crm`). Não foi criada rota de contagem: seria uma segunda forma de
  ler os alertas (guardrails 3.6). A lista traz os 50 mais recentes; com os 50
  não lidos, o texto para leitor de tela diz "50 ou mais".
- Atualiza ao abrir o painel, a cada troca de tela, a cada minuto e logo
  depois de marcar um alerta como lido na tela Alertas (evento
  `pacec:alerts-changed`). A varredura do DJEN roda de hora em hora
  (entrega 005), então um minuto de atraso não perde nada.
- Acessibilidade: o link recebe `aria-label` "Alertas, N não lidos"; com o
  menu recolhido o mesmo texto vai no `title`.
- Falha na contagem mantém o último número e registra aviso no console do
  navegador, só com a mensagem do erro.

| Onde                                  | Mudança                                                    |
| ------------------------------------- | ---------------------------------------------------------- |
| `src/lib/alerts.ts`                   | Contagem de não lidos e texto do selo                      |
| `src/components/app-shell.tsx`        | Busca periódica e selo no item Alertas                     |
| `app/(authenticated)/notifications/…` | Avisa o menu depois de marcar um alerta como lido          |
| `app/styles/app-shell.css`            | Selo no canto do ícone, nos dois temas e no menu recolhido |

## Verificações executadas

| Verificação                                          | Resultado                                                                                     |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `apps/juridico-web/src/lib/alerts.test.ts` (4 novos) | Conta só não lidos; sem selo com zero; singular/plural; 9+ acima de 9; "50 ou mais" no limite |
| `bun run check` no worktree                          | lint 21/21, typecheck 21/21, `test:juridico` 139 testes + 7 da API, 0 falhas, build 21/21     |
| Prettier e ESLint nos arquivos alterados             | Sem apontamento                                                                               |
| Menu renderizado no Chromium com o CSS real          | Selo legível no menu aberto e recolhido, temas claro e escuro                                 |

## O que NÃO foi testado

- **Painel com sessão**: o agente não tem credencial. Falta o responsável
  conferir o selo com alertas reais, sumindo ao marcar como lido, e o menu
  recolhido nos dois temas.
- Nenhum dado foi criado ou alterado.

## Operação

Sem migration e sem mudança em `packages/*`: não é preciso reiniciar a API.
O painel (`next dev`) recarrega sozinho.

## Reversão

Reverter o commit desta entrega. Não há dado a desfazer.
