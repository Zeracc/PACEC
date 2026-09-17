# Entrega 011 — cartão da intimação, lead abrindo a conversa e ícones

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`006-juridico-intimacao-processo.md`](006-juridico-intimacao-processo.md),
> [`010-juridico-cliente-sem-whatsapp.md`](010-juridico-cliente-sem-whatsapp.md).

Status: implementado e verificado por teste, build e subida do painel.
**Aguarda a validação do responsável no painel** antes do merge em `main`.
Sem migration, sem rota nova na API, nenhuma mensagem enviada.

Produto afetado: **Jurídico**, só `apps/juridico-web` e documentação. Branch
`feat/juridico-processo-leads-icones`, a partir de
`fix/juridico-intimacao-espacamento` (`94c3631`), que mexe no mesmo cartão e
ainda não estava em `main`.

## Pedido

1. Na tela do processo, separar a estrutura da intimação do resumo para o
   cliente, com o resumo abaixo, de forma que o advogado entenda o que está
   sendo feito.
2. Tirar **Respostas pelo WhatsApp** de Processos; erro de entrega vai para
   **Alertas**, com acesso direto ao processo.
3. Clicar no lead leva a uma página 404.
4. Tirar o título (H1) **Conversas** da tela de conversas.
5. Melhorar todos os ícones.

## O que já estava feito

O item 2 saiu na entrega 010 (`14dfd7d`): não há mais **Respostas pelo
WhatsApp** no código do painel, e a falha de entrega gera
`JUDICIAL_DELIVERY_NOT_DELIVERED` em Alertas com **Ver processo**. O
`dev:juridico` do responsável (iniciado em 17/09/2026 02:53) já roda esse
código. Sobrava um parágrafo em `docs/juridico-runtime.md` mandando o
advogado para essa seção; foi corrigido.

A 010 também já tinha separado o cartão em dois blocos, mas só com um título
numerado e uma linha entre eles. O item 1 foi refeito abaixo.

## Causa do 404

A tela Clientes e os cartões do Funil apontavam para `/leads/:id`. Essa
página existe só no Contábil (`apps/web/app/(authenticated)/leads/[id]`, com
proposta, pagamento e documentos) e nunca foi criada no Jurídico. Os links
vieram na cópia das telas do CRM.

Não foi criada uma página de lead no Jurídico: a tela Conversas já mostra o
lead ao lado das mensagens (etapa, status, responsável e autorização de
envio), e uma segunda tela para isso seria um fluxo paralelo (guardrails
3.6). O clique abre `/conversations?lead=<id>`: a tela busca o lead em
`GET /leads/:id` (rota do `@pacec/crm` que já existia) e abre a conversa mais
recente dele. Só o id vai na URL, sem nome nem telefone. Os 30 leads do banco
jurídico local têm conversa (contagem somente leitura); lead sem conversa
mostra "Este cliente ainda não tem conversa pelo WhatsApp.".

## O que mudou

| Onde                                                    | Mudança                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `processes/[id]/page.tsx` (cartão da intimação)         | Cabeçalho com a manchete, data, tribunal e um selo de situação (**Aguardando sua decisão**, **Cliente avisado**, **Aviso não entregue**…)                                                                                 |
|                                                         | **1 Intimação recebida**: aviso de que nada dali vai ao cliente; processo, movimento, tipo e quem recebeu em campos; **O que fazer** em destaque; consulta ao tribunal com as movimentações novas; inteiro teor recolhido |
|                                                         | **2 Comunicação ao cliente**, em bloco próprio com borda de destaque: os três passos (você aprova → aviso curto pedindo VER → resumo só depois do VER), situação, resumo aprovado, contato, resumo a revisar e botões     |
| `src/lib/case-intimations.ts`                           | `intimationStage`: o selo do cabeçalho                                                                                                                                                                                    |
| `leads/page.tsx`, `pipeline/page.tsx`                   | Lead abre a conversa dele (`src/lib/lead-links.ts`)                                                                                                                                                                       |
| `conversations/page.tsx`                                | Sem o H1 **Conversas**. Com `?lead=`, abre a conversa do lead e a mantém aberta mesmo fora da primeira página da lista; clicar em outra conversa volta ao comportamento normal                                            |
| `src/components/icons.tsx`                              | Ícones em SVG de traço, mesma grade e cor herdada (`currentColor`), no lugar dos caracteres Unicode (◫ ◌ ◇ ☷ § ♙ ⚙ ↪ ⌕ ⌁ ⌘ …), que mudavam de desenho e peso conforme a fonte                                            |
| Menu, Painel, Funil, Conversas, Preferências e processo | Ícones do menu, recolher menu, sair, fechar, tema claro/escuro, indicadores e cartões do Painel, resumo do Funil, busca, paginação e envio de mensagem, voltar para Processos                                             |
| `app/styles/*.css`                                      | Alinhamento dos SVGs; estilos do cartão da intimação nos dois temas                                                                                                                                                       |
| `docs/juridico-runtime.md`                              | Parágrafo de reenvio atualizado (sem Respostas pelo WhatsApp)                                                                                                                                                             |

Regras preservadas: nada vai ao cliente sem aprovação; aviso curto sem
conteúdo; resumo só depois do VER; `UNKNOWN` só com segundo clique; cliente
sem WhatsApp fora da lista de quem recebe. A lógica dos botões e as chamadas
à API do cartão não mudaram, só a organização.

## Verificações executadas

| Verificação                                            | Resultado                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `panel-routes.test.ts` **antes** da correção dos links | Falha: `leads/page.tsx → /leads/${lead.id}` e `pipeline/page.tsx → /leads/${lead.id}` sem página |
| `bun install --frozen-lockfile` no worktree            | Sem alteração do lockfile                                                                        |
| `bun run check` no worktree                            | lint 21/21, typecheck 21/21, `test:juridico` 135 testes + 7 da API, 0 falhas, build 21/21        |
| Prettier nos arquivos alterados                        | Sem apontamento                                                                                  |

Testes novos:

| Arquivo                                              | Cobre                                                                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/juridico-web/src/lib/panel-routes.test.ts`     | Todo link interno do painel (`href`) leva a uma página existente no App Router; o lead abre `/conversations`, e `/leads/:id` não existe |
| `apps/juridico-web/src/lib/case-intimations.test.ts` | Selo do cartão: decisão pendente, não comunicada, aviso na fila, entregue, incerto e não entregue                                       |

## Ajuste: texto da comunicação na tela Intimações

Pedido do responsável em 17/09/2026: ao expandir uma comunicação em
**Intimações**, o texto ficava numa coluna estreita e comprida, ruim de ler.

Causa: o `<details>` com o inteiro teor ficava dentro da célula **Conteúdo**
da tabela. A largura dessa célula vem das outras linhas (células com
`white-space: nowrap`), então o texto quebrava a cada poucas palavras. O
código veio assim desde `476614b` e não foi mexido pela 011.

Correção em `intimations/page.tsx` e nos estilos: a célula **Conteúdo** mostra
só o selo e o botão **Ler intimação** / **Ocultar texto**, que usa
`aria-expanded`. O texto abre numa linha logo abaixo da comunicação
(`colSpan` na largura da tabela, mesmo padrão de **Processos** em Equipe), com
largura de leitura de ~96 caracteres, entrelinha maior e o tipo e o número do
processo no topo. O aviso de cancelamento vai junto. Dá para abrir mais de
uma comunicação ao mesmo tempo. A API e as ações (**Dar ciência**, **Revisar no
processo**) não mudaram.

Verificações: `bun run check` num worktree com a alteração (lint 21/21,
typecheck 21/21, `test:juridico` 135 testes + 7 da API, 0 falhas, build
21/21) e Prettier nos arquivos alterados. Para conferir o layout, a tabela foi
renderizada no Chromium (Playwright) com o CSS real do painel e texto
fictício, a 1540 px de largura, nos temas claro e escuro. Não há teste
automático de layout: a correção é só de marcação e CSS.

## O que NÃO foi testado

- **Telas no navegador com sessão**: o agente não tem credencial do painel.
  Falta o responsável conferir, nos dois temas: o cartão da intimação, o
  clique no lead em Clientes e no Funil, Conversas sem título, os ícones
  (menu aberto e recolhido) e o texto da comunicação em Intimações.
- Nenhum dado foi criado ou alterado.

## Operação

Sem migration e sem mudança em `packages/*`: não é preciso reiniciar a API.
O painel (`next dev`) recarrega sozinho ao trocar de branch.

## Reversão

Reverter o commit desta entrega. Não há dado a desfazer.
