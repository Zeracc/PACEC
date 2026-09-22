# Entrega 021 — poda das tabelas do Contábil no banco do Jurídico

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 020](020-juridico-painel-numeros-reais.md),
> [entrega 019](019-juridico-resposta-pelo-painel.md).

Status: implementado, aplicado no banco local e verificado com a API em
execução em 22/09/2026. **Pendente de validação do responsável.**

Branch `feat/juridico-poda-tabelas-contabeis`, empilhado sobre
`feat/juridico-painel-numeros-reais` (020). Merge em ordem: 014 a 020, esta.

## O que saiu

Oito tabelas e cinco tipos que só existiam para o Contábil:

| Tabela                                         | Por que sai                                                   |
| ---------------------------------------------- | ------------------------------------------------------------- |
| `FollowUp`, `FollowUpSequence`, `FollowUpStep` | acompanhamentos, removidos do Jurídico na entrega 009         |
| `MessageTemplate`                              | modelos de mensagem do Contábil; nenhuma tela do Jurídico usa |
| `OutboxMessage`                                | fila do worker contábil, que não roda aqui (entrega 018)      |
| `BusinessProcess`, `ProcessChecklistItem`      | abertura de empresa e seu checklist                           |
| `ProcessedWebhookEvent`                        | registro de webhooks do Contábil                              |

O schema do Jurídico foi de 28 para **20 tabelas**. Os repositórios caíram de
3.215 para 2.187 linhas. Saíram também do CRM a pasta `followups` inteira, as
rotas de modelos de mensagem e a rota de reenvio da fila contábil — nada disso
tinha tela no Jurídico.

## Defeito encontrado: a confirmação de reunião também não era enviada

Ao tirar a outbox, o compilador apontou o terceiro ponto que dependia dela: a
confirmação de reunião ("Sua reunião está agendada/foi reagendada para…"),
enviada quando a equipe marca ou remarca pelo painel. Ia para a fila do
Contábil e **nunca chegava ao cliente**, como a resposta do painel na entrega
019 e pelo mesmo motivo.

Agora ela entra na fila do Jurídico, na mesma transação da mensagem, com as
mesmas regras de envio. Um teste cobre o caminho e falha se a entrega deixar de
ser gravada.

## Verificações executadas

| Verificação                              | Resultado                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| `bun run format:check` e `bun run check` | limpos; 162 + 19 + 15 testes, 0 falhas                                  |
| `schema.test.ts`                         | as oito tabelas entraram na lista que não pode voltar ao schema         |
| Teste da confirmação de reunião          | entrega `PANEL_REPLY` criada; mutação sem a gravação faz o teste falhar |
| Migration gerada pelo Prisma             | só `DROP` das 8 tabelas, das chaves delas e de 5 tipos; nada mais       |
| Backup verificado antes de aplicar       | 40 tabelas conferidas (`pacec-juridico-20260922T192721Z.dump`)          |
| Aplicação no banco local                 | 28 → 20 tabelas; `migrate status` "up to date"                          |
| API em execução contra o banco podado    | 12 rotas respondem 200, inclusive detalhe do lead, conversa e Painel    |

Linhas apagadas no banco local: 14 em `FollowUp`, 4 em `BusinessProcess` e 4 em
`ProcessChecklistItem`, todas de 11/09/2026, anteriores à separação. As outras
cinco tabelas estavam vazias. O responsável autorizou apagar dados nesta
conversa, e o backup acima as contém.

## O que **não** foi testado

- O painel no navegador depois da poda: a verificação foi por HTTP, com uma
  cópia da API em outra porta. O `dev:juridico` do responsável continua com o
  código anterior até ser reiniciado.
- Envio real da confirmação de reunião a um número verdadeiro.
- O banco demo (`pacec-juridico-demo-db`) segue no schema antigo, de propósito
  (entrega 017).

## Como reverter

Reverter os commits devolve o código, mas **não** as tabelas: restaure
`backups/pacec-juridico-20260922T192721Z.dump` para voltar o banco.
