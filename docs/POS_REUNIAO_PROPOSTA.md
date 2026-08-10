# Pos-reuniao, proposta e liberacao operacional

## Auditoria

- Lead, appointment, historico, auditoria, usuarios e funil ja existem em Prisma e nos repositories compartilhados.
- O fluxo de WhatsApp, qualificacao, agendamento, reagendamento, cancelamento, lembretes e resultado do agendamento permanece preservado.
- Ja havia estruturas de `Proposal`, `Sale`, `Payment`, `BusinessProcess`, `LeadHistory`, `AuditLog`, `ProposalEvent` e `PaymentWebhookEvent`.
- Os status tecnicos permanecem em ingles para preservar compatibilidade:
  - `DRAFT` = RASCUNHO
  - `SENT` = ENVIADA
  - `AWAITING_PAYMENT` = AGUARDANDO_PAGAMENTO
  - `PAID` = PAGA
  - `REJECTED` = RECUSADA
  - `EXPIRED` = EXPIRADA
  - `CANCELED` = CANCELADA
- As etapas de funil usadas pelo modulo sao: `Reuniao realizada`, `Proposta enviada`, `Aguardando pagamento`, `Documentos pendentes`, `Em abertura` e `Perdido`.

## Implementacao

- Ao marcar reuniao como realizada, o painel pode enviar anotacoes internas com resumo, duvidas/decisoes, servico definido, responsavel e observacoes comerciais.
- Propostas podem ser criadas pelo lead a partir de modelos reutilizaveis:
  - abertura de empresa;
  - alteracao contratual;
  - troca de contador.
- O usuario interno pode ajustar valor, prazo, escopo, validade e observacoes antes do envio.
- O envio da proposta gera token publico seguro com hash no banco, prazo de expiracao e mensagem de WhatsApp via outbox.
- O cliente pode visualizar a proposta pelo link publico, aceitar ou recusar com motivo opcional.
- Aceite e pagamento sao idempotentes:
  - aceite repetido retorna a venda existente;
  - webhook de pagamento repetido retorna duplicidade sem reaplicar efeitos.
- O provider de pagamento esta desacoplado por `PaymentProvider`; o provider `mock` cria checkout demonstrativo e valida assinatura no webhook.
- Pagamento confirmado atualiza proposta, venda, historico, auditoria, funil e WhatsApp, mas nao cria processo automaticamente.
- A criacao do processo de abertura e uma acao explicita do painel:
  - permitida automaticamente quando existe venda/cobranca paga;
  - permitida sem pagamento somente com justificativa de liberacao manual;
  - cria checklist preparado, mas nao solicita documentos automaticamente neste modulo.

## Variaveis

- `PUBLIC_APP_URL`: URL usada para links publicos de proposta e checkout mock.
- `PAYMENT_PROVIDER`: provider ativo, atualmente `mock`.
- `PAYMENT_DUE_DAYS`: prazo padrao da cobranca criada apos aceite.
- `MOCK_PAYMENT_WEBHOOK_SECRET`: segredo exigido no webhook mock.

## Roteiro Manual

1. Agendar uma reuniao por WhatsApp e marcar como realizada no painel.
2. Preencher as anotacoes internas do resultado da reuniao.
3. Criar proposta no lead usando um modelo e ajustar valor/prazo/observacoes.
4. Enviar a proposta por WhatsApp e abrir o link publico recebido.
5. Aceitar a proposta no link publico.
6. Confirmar pagamento mock pelo painel.
7. Verificar lead em `Documentos pendentes`.
8. Criar processo de abertura pelo painel.
9. Abrir o processo e confirmar que o checklist foi criado sem documento solicitado automaticamente.

## Testes

- `bun run db:test:deploy`
- `bun run --filter @pacec/api test:commercial`
- `bun run --filter @pacec/api test:processes`
- `bun run --filter @pacec/api typecheck`
- `bun run --filter @pacec/web typecheck`
- `bun run --filter @pacec/api lint`
- `bun run --filter @pacec/web lint`
