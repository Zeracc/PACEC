# Entrega 020 — Painel com os números do Jurídico

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 018](018-juridico-separacao-limpeza.md),
> [entrega 019](019-juridico-resposta-pelo-painel.md).

Status: implementado e verificado no navegador em 22/09/2026. **Pendente de
validação do responsável.**

Branch `feat/juridico-painel-numeros-reais`, empilhado sobre
`fix/juridico-resposta-pelo-painel` (019). Merge em ordem: 014 a 019, esta.

## O problema

O Painel do Jurídico mostrava três indicadores calculados sobre tabelas do
**Contábil**. Todos davam sempre zero, e um deles enganava: no Jurídico,
"processo" é processo judicial, não abertura de empresa.

| Antes                                           | Vinha de                                 | Agora                                                   |
| ----------------------------------------------- | ---------------------------------------- | ------------------------------------------------------- |
| "Processos sem movimentação"                    | `BusinessProcess` (abertura de empresa)  | "Processos sem consulta há 7 dias", de `judicial.cases` |
| Gráfico "Fluxo de mensagens" (fila do Contábil) | `OutboxMessage`                          | "Envios pelo WhatsApp", de `judicial.deliveries`        |
| "Webhooks pendentes" e "Falhas permanentes"     | `ProcessedWebhookEvent`, `OutboxMessage` | "Recebidas em 24h" e "Falhas de envio (7 dias)"         |

"Próximas reuniões" já era do Jurídico e ficou como estava.

O gráfico agora mostra **Na fila, Enviando, Entregues, Incertos e Falha**, as
situações reais da fila do worker jurídico. `DELIVERED` e `READ` entram em
"Entregues": para a equipe, o que importa é ter chegado.

Saíram do resumo dois campos que ninguém lia: `overdueFollowUps` (follow-ups,
removidos do Jurídico na entrega 009) e `pendingDocuments` (checklist de
abertura de empresa).

## Como foi feito

`packages/judicial-store/src/panel-metrics.ts` monta a consulta do schema
`judicial` e o `DashboardService` do CRM junta com os números do CRM, no mesmo
client Prisma. É o mesmo desenho da entrega 019: o SQL do schema `judicial`
fica no pacote dono dele, e o CRM só executa.

Nenhuma tabela foi removida ainda — isso é a poda, que vem a seguir.

## Verificações executadas

| Verificação                                    | Resultado                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| Teste novo (PostgreSQL real, dois escritórios) | contagens certas e **isoladas**: os dados do outro escritório não entram   |
| Mutação: consulta sem o filtro de escritório   | o teste falha                                                              |
| `bun run format:check` e `bun run check`       | limpos; 162 + 19 + 15 testes, 0 falhas                                     |
| Painel no navegador, com a API nova            | os cinco rótulos novos aparecem, nada do Contábil sobrou, console sem erro |

Números reais do banco local no momento da conferência: 9 processos sem
consulta há 7 dias, 5 mensagens recebidas em 24 horas, 35 entregas concluídas e
2 incertas nos últimos 30 dias.

A verificação no navegador foi feita com uma cópia da API em outra porta, com o
tráfego redirecionado pelo próprio teste: o `dev:juridico` do responsável
continuou intocado. A cópia foi encerrada e a captura de tela apagada, por
conter dados de clientes.

## Efeito da troca entre versões

Enquanto a API antiga responde e o painel já é o novo, o gráfico ficava sem
dados e derrubava a tela. O componente passou a tolerar a ausência do campo.
**Depois do merge, reinicie o `dev:juridico`**: a API não recarrega pacotes do
workspace.

## O que **não** foi testado

- O período do gráfico (30 dias) e a janela de 7 dias não são configuráveis
  pela tela.
- "Processos sem consulta" conta processos que nunca foram consultados; não
  distingue processo novo de processo esquecido.

## Como reverter

Reverter os commits devolve os indicadores antigos, que existem enquanto as
tabelas do Contábil não forem removidas do schema do Jurídico.
