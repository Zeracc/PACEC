# Propostas, vendas e preparação para OCR

O fluxo comercial preserva o preço histórico e permite registrar uma primeira
venda sem depender de gateway de pagamento ou provedor de OCR.

## Fluxo de venda

1. Em **Configurações**, cadastre um serviço com valor, taxa inicial e forma de
   cobrança (`ONE_TIME` ou `MONTHLY`).
2. Uma alteração de preço cria uma nova `ServicePrice`; propostas antigas
   continuam apontando para a versão usada na criação.
3. No detalhe do lead, crie uma proposta. O sistema copia os valores para
   `Proposal`, aplica o desconto e congela a primeira cobrança.
4. A proposta pode ser enviada pela conversa ativa do WhatsApp. A mensagem e o
   item de outbox são gravados na mesma transação.
5. O registro do aceite cria `Sale`, muda o lead para `WON`, cancela follow-ups
   pendentes e publica `SaleConfirmed` na outbox.
6. Enquanto não houver gateway ativo, o pagamento pode ser registrado como
   pendente ou confirmado manualmente.

O aceite registrado no painel é uma confirmação operacional. Assinatura
eletrônica, checkout e conciliação bancária continuam sendo evoluções futuras.

## Entrada documental

Cada serviço pode ter seu próprio checklist documental. Em **Configurações**, o
operador define nome, ordem, obrigatoriedade, formatos aceitos e se o item será
candidato ao OCR. Itens desativados deixam de aparecer para novos atendimentos,
sem apagar o histórico já vinculado aos leads.

Uma mídia recebida em uma conversa ligada ao lead pode ser associada a um item
do checklist e classificada como `LeadDocument`. O sistema impede que a mesma
mídia seja classificada duas vezes e rejeita formatos incompatíveis com o item.
O registro guarda:

- tipo e estado da revisão humana;
- requisito documental do serviço, quando aplicável;
- referência à `MessageMedia` original;
- estado do OCR;
- provedor, texto, campos estruturados e confiança da extração;
- observações de revisão.

No detalhe do lead, o progresso considera os itens obrigatórios com pelo menos
um documento recebido e não rejeitado. A validação humana continua explícita e
é mostrada separadamente no checklist.

O contrato `DocumentProcessor` em `@pacec/contracts` é o ponto de extensão para
um adaptador futuro. O adaptador deverá ler a mídia armazenada, atualizar os
estados `PENDING -> PROCESSING -> COMPLETED | FAILED` e nunca fazer chamadas
externas dentro da transação que registra o documento.

O campo `ocrEnabled` representa somente a elegibilidade configurada pelo
escritório. Nesta entrega ele não dispara processamento externo, evitando custo
ou envio de dados a terceiros antes da escolha do provedor e da política de
consentimento.

## Endpoints

```text
POST  /services/:id/prices
POST  /services/:id/document-requirements
PATCH /service-document-requirements/:id
POST  /leads/:leadId/proposals
POST  /proposals/:id/send
POST  /proposals/:id/accept
PATCH /sales/:id/payment
POST  /leads/:leadId/documents
PATCH /lead-documents/:id/review
```

## Preparação local

```bash
bun run db:up
bun run db:deploy
bun run db:test:deploy
bun run test:commercial
```

Antes da primeira venda real, valide preço, texto da proposta, autorização do
operador, instância WhatsApp, política de aceite e forma de comprovação do
pagamento com o escritório piloto.
