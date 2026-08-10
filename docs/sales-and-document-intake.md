# Propostas, processos documentais e OCR

## Estado implementado em 2026-08-06

O aceite da proposta cria de forma idempotente um `BusinessProcess` e copia os
requisitos ativos do serviço para `ProcessChecklistItem`. Essa cópia preserva o
checklist do processo mesmo que a configuração do serviço mude depois.

O sistema solicita um item por vez. Quando existe exatamente um item com status
`REQUESTED`, a mídia recebida é associada automaticamente ao processo e ao item.
Zero ou mais de uma pendência mantêm a mídia sem classificação automática e
encaminham a conversa para revisão humana.

Itens elegíveis publicam `OCR_PROCESS` na outbox. O worker usa
`OCR_PROVIDER=mock` no ambiente local para produzir um schema vazio e
determinístico de RG/CNH ou comprovante de endereço. O resultado nunca altera o
cadastro e só muda o item para aprovado após revisão explícita no painel
**Processos**. Um provider real continua dependendo das decisões de LGPD e
fornecedor listadas abaixo.

O fluxo comercial preserva o preço histórico e permite registrar uma primeira
venda sem depender de gateway de pagamento ou provedor externo de OCR.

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

Os contratos `DocumentProcessor` e `OcrProvider` em `@pacec/contracts` são o
ponto de extensão dos adapters. O worker atualiza os estados
`PENDING -> PROCESSING -> COMPLETED | FAILED`; nenhuma chamada de OCR ocorre na
transação que registra a mídia.

O campo `ocrEnabled` representa a elegibilidade configurada pelo escritório.
Com o provider local ele exercita a fila e a revisão sem enviar dados a
terceiros. Use `OCR_PROVIDER=disabled` quando nem mesmo esse ciclo deve rodar.

## PaddleOCR autohospedado

O PACEC agora inclui um adapter para o [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), executado como serviço interno no perfil Docker `ocr`. O worker lê o arquivo do storage privado (local compartilhado ou R2), envia os bytes por HTTP autenticado ao serviço e preserva o resultado na mesma fila assíncrona já usada pelo mock.

Para habilitar no piloto, use armazenamento R2, gere `PADDLEOCR_API_TOKEN` com pelo menos 24 caracteres e configure:

```dotenv
OCR_PROVIDER=paddleocr
PADDLEOCR_API_URL=http://ocr:8088
PADDLEOCR_API_TOKEN=<segredo-interno>
PADDLEOCR_TIMEOUT_MS=120000
PADDLEOCR_LANGUAGE=pt
PADDLEOCR_DEVICE=cpu
```

Suba também o perfil `ocr`:

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full --profile ocr up -d --build
```

O serviço aceita JPEG, PNG, WEBP e PDF, nunca recebe uma URL pública do documento e exige o token interno. Ele retorna texto, confiança média, número de páginas e candidatos de CPF, CNPJ e data. Esses dados são sempre sugestões: nenhuma informação extraída atualiza o cadastro antes da revisão humana no painel.

Na primeira inicialização, o PaddleOCR baixa os modelos oficiais em um volume persistente. Faça esse download durante a preparação controlada do ambiente e somente considere o OCR pronto após o health check do container ficar saudável.

## Roadmap do provider real de OCR

Esta evolução deve ser implementada de forma assíncrona e liberada primeiro
para o escritório piloto por feature flag.

### Fase 1 — validar o PaddleOCR no piloto

- manter a publicação `OCR_PROCESS` somente para requisitos com
  `ocrEnabled = true`;
- controlar tentativas, timeout, idempotência e fila de falhas;
- registrar provedor, duração, custo estimado e erro normalizado, sem armazenar
  credenciais ou conteúdo sensível nos logs;
- permitir reprocessamento manual por um operador autorizado.

Critério de aceite: o recebimento do webhook não aguarda o provedor de OCR, uma
falha externa não perde o documento e a mesma solicitação não gera duas
extrações concorrentes.

### Fase 2 — extração contábil estruturada

- definir schemas versionados por tipo documental;
- começar por CNPJ, CPF, razão social, nome empresarial, endereço, datas e
  quadro societário;
- normalizar CNPJ/CPF e datas antes de persistir os campos;
- armazenar confiança por campo e a versão do schema utilizado;
- encaminhar campos abaixo do limite de confiança para revisão humana.

Critério de aceite: o texto original permanece disponível para auditoria, os
campos extraídos são validados pelo schema e nenhuma extração altera
automaticamente o cadastro oficial do cliente.

### Fase 3 — conferência humana e operação

- exibir documento e campos extraídos lado a lado;
- permitir corrigir, aprovar ou rejeitar cada campo;
- registrar responsável, data e valores anteriores na auditoria;
- mostrar pendências, falhas e tempo médio de processamento no painel;
- medir taxa de acerto, revisão manual, custo por documento e economia de tempo.

Critério de aceite: apenas dados aprovados seguem para o cadastro ou para uma
integração contábil, e toda correção pode ser rastreada.

### Fase 4 — integrações e evolução de produto

- criar adaptadores de exportação sem acoplar o domínio a um único software
  contábil;
- disponibilizar webhook de documento aprovado e exportação CSV/JSON;
- integrar, conforme demanda do cliente piloto, cadastro empresarial, abertura
  de tarefas e dossiê documental;
- adicionar limites por plano, consumo mensal e custo excedente de OCR;
- evoluir consentimento, retenção, exclusão e acesso aos dados conforme a LGPD.

Critério de aceite: uma integração indisponível pode ser reprocessada sem nova
extração e sem bloquear o atendimento pelo WhatsApp.

### Decisões necessárias antes da implementação

1. Provedor inicial de OCR e região onde os dados serão processados.
2. Tipos documentais do primeiro escritório piloto.
3. Campos obrigatórios e limite mínimo de confiança por tipo.
4. Política de consentimento, retenção e exclusão de documentos.
5. Franquia mensal e forma de repassar o custo do OCR ao cliente.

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
