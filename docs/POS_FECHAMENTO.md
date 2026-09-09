# Pós-fechamento: proposta, pagamento e onboarding societário

> Fluxo atual: após a confirmação do pagamento, o cliente recebe um único link
> seguro para preencher os dados da empresa e de todos os sócios e enviar as
> cópias de identificação e comprovante de endereço. A coleta sequencial pelo
> WhatsApp permanece apenas como compatibilidade de processos legados/manuais.

## Objetivo e estado da implementação

Este módulo continua o fluxo já existente de WhatsApp, qualificação e reunião.
Ele não cria um CRM paralelo: `Contact`, `Lead`, `Service`, `PipelineStage`,
`Conversation`, `Message`, `FollowUp`, `Appointment` e `AuditLog` continuam
sendo as entidades centrais.

O fluxo implementado é:

```text
reunião realizada -> proposta enviada -> aceite -> cobrança
-> webhook/confirmacão mock idempotente -> processo
-> portal seguro com empresa, todos os sócios e documentos -> storage privado -> OCR assíncrono
-> revisão humana -> pronto para abertura
```

O processo não é criado pelo simples aceite. Ele nasce exclusivamente após um
pagamento confirmado no backend; não existe liberação manual que contorne essa
regra.

## Inventário anterior e reaproveitamento

### Lead e funil

- `Lead` pertence a uma organização, contato, serviço e etapa do pipeline.
- `Lead.status` representa o estado agregado (`NEW`, `QUALIFYING`,
  `QUALIFIED`, `NURTURING`, `WON`, `LOST`). As etapas operacionais detalhadas,
  inclusive **Reunião realizada**, ficam em `PipelineStage`.
- Mudanças são feitas por `LeadsService`, serviços de qualificação,
  agendamento e comercial. `LeadHistory` e `AuditLog` preservam antes/depois,
  ator e data.
- O seed configura as etapas: Novo, Em qualificação, Aguardando agendamento,
  Reunião agendada, Reunião realizada, Proposta enviada, Aguardando pagamento,
  Documentos pendentes, Em abertura, Concluído e Perdido.

### Entidades comerciais e operacionais

Já existiam `Service`, `ServicePrice`, `Proposal`, `Sale`, `LeadDocument`,
`ServiceDocumentRequirement`, `BusinessProcess` e `ProcessChecklistItem`.
Foram estendidas, sem duplicação, com:

- histórico explícito de proposta (`ProposalEvent`);
- escopo, prazo estimado e token público armazenado somente como hash;
- cobrança provider-neutral (`Payment`) e eventos de webhook idempotentes
  (`PaymentWebhookEvent`);
- dados societários no processo;
- responsável, notas, datas de revisão e motivo de rejeição no checklist;
- hash SHA-256, origem e data de recebimento da mídia;
- estados de proposta, cobrança, processo e checklist necessários ao
  pós-fechamento.

`Contact` é o cadastro do cliente potencial e `Lead` é a oportunidade. O módulo
não criou uma entidade `Client` sem uma necessidade de domínio já validada.

### Uazapi, webhook e mídia

- Entrada pública pelo Nginx/Tunnel:
  `POST /api/webhooks/whatsapp/uazapi/:instanceId/:secret`.
- Rota interna da API, depois que o Nginx remove `/api`:
  `POST /webhooks/whatsapp/uazapi/:instanceId/:secret`.
- `UazapiWhatsAppProvider` valida o segredo e normaliza o payload para o
  contrato comum de WhatsApp.
- `WebhookIngestionService` valida a instância e persiste
  `ProcessedWebhookEvent` com chave única `(provider, externalEventId)`.
- `WebhookProcessingService` usa claim transacional, lock por conversa,
  tentativas e backoff. Duplicatas apenas incrementam `duplicateCount`.
- Durante a coleta, respostas no formato `campo: valor` são ligadas diretamente
  aos itens declarativos do checklist, como CPF, estado civil e profissão, sem
  passar pelo OCR. Fora da coleta, texto segue para a qualificação existente.
- Mídia com MIME compatível é ligada ao único documento pendente ou classificada
  pela legenda/nome do arquivo. Com vários tipos pendentes e sem identificação
  inequívoca, vira **Documento não associado** e a conversa vai para revisão
  humana.
- O recebimento gera confirmação no WhatsApp, mas nunca aprovação automática.

### Painel e API

- O frontend Next.js usa `src/lib/api.ts`, cookies de sessão e
  `NEXT_PUBLIC_API_URL`.
- O NestJS aplica autenticação e permissões globalmente. Rotas públicas são
  marcadas explicitamente com `@Public()`.
- As telas de lead e processo consomem as mesmas entidades Prisma expostas por
  repositories com escopo obrigatório de organização.
- `/processes` lista processos e documentos não associados;
  `/processes/:id` reúne checklist, documentos, OCR, dados societários e
  histórico.

### Providers e jobs

| Capacidade | Implementação local            | Extensão/configuração               |
| ---------- | ------------------------------ | ----------------------------------- |
| WhatsApp   | `MockWhatsAppProvider`         | `UazapiWhatsAppProvider`            |
| Agenda     | `LocalCalendarProvider`        | contrato `CalendarProvider`         |
| Pagamento  | `MockPaymentProvider`          | contrato `PaymentProvider`          |
| Storage    | `LocalDocumentStorageProvider` | `R2DocumentStorageProvider`         |
| OCR        | `MockOcrProvider`              | contrato `OcrProvider`              |
| Jobs       | PostgreSQL + worker/outbox     | polling, claim, retry e dead letter |

Follow-ups de proposta, pagamento e documento têm regras centralizadas em
`apps/api/src/followups/rules.ts`, chave de deduplicação e cancelamento por
resposta/avanço. `Organization.postClosingFollowUpsEnabled` permite desativar
essa família por escritório; o worker cancela itens ainda pendentes quando a
opção está desligada. O painel já destaca processo parado e processo sem
responsável para atuação interna, sem disparar mensagens excessivas ao cliente.

## Decisões técnicas

### Propostas reutilizáveis

`Service` é o modelo reutilizável de escopo e `ServicePrice` mantém versões de
preço. A proposta copia valores, escopo, prazo e validade, preservando o
histórico mesmo após uma mudança na configuração do serviço. O seed inclui:

- Abertura de empresa;
- Alteração contratual;
- Troca de contador.

Ao enviar, o backend cria um token aleatório de 256 bits, persiste apenas
SHA-256 e inclui o link no WhatsApp. O link permite visualizar e aceitar a
proposta, expira na validade da proposta (ou em 30 dias) e não revela IDs
sequenciais ou credenciais.

### Pagamentos

`PaymentProvider` isola checkout, consulta de status e normalização de webhook.
O provider mock gera uma referência estável a partir da chave de idempotência.
`PaymentWebhookEvent` possui unicidade por provider/evento. Uma confirmação
repetida não cria outro processo, mensagem ou cobrança.

Para demonstração e integração há duas entradas, ambas convergindo para a mesma
orquestração idempotente:

- `POST /public/payments/mock/:reference/confirm`, acionada somente pela página
  do checkout mock para simular o evento do gateway;
- `POST /webhooks/payments/mock`, que exige `x-payment-signature`.

Um gateway real deve implementar `PaymentProvider`, validar assinatura nativa e
ser selecionado por configuração. O painel interno não possui ação para gravar
`PAID` diretamente.

A confirmação cria ou recupera o processo de forma idempotente e solicita o
checklist completo. Sem venda `PAID`, criação, avanço, revisão e reprocessamento
de OCR ficam bloqueados. Em caso de estorno, a venda passa a `REFUNDED` e as
ações do processo voltam a ser bloqueadas. Processos legados sem `saleId` só
podem ser associados depois de uma confirmação de pagamento válida e quando
existe uma única venda paga para o lead; casos ambíguos são recusados.

### Processo e checklist

Estados principais usados no fluxo novo:

- processo: `AWAITING_DOCUMENTS`, `DOCUMENTS_UNDER_REVIEW`,
  `DOCUMENTS_PENDING`, `READY_FOR_OPENING`, `IN_OPENING`, `COMPLETED`,
  `CANCELED`;
- checklist: `PENDING`, `REQUESTED`, `RECEIVED`, `UNDER_REVIEW`, `APPROVED`,
  `REJECTED`, `NOT_APPLICABLE`.

Estados legados de processo foram preservados para compatibilidade com dados e
integrações anteriores. Cada processo recebe uma cópia imutável do checklist
configurado. Para abertura de empresa, o fallback/seed contém documento
pessoal, CPF quando necessário, comprovante de endereço, estado civil e
profissão, dados de sócios, endereço empresarial, atividade/CNAE, capital
social e percentual de participação.

Todos os itens pendentes são solicitados juntos, divididos em **cópias de
documentos** e **dados que podem ser respondidos em texto**. Documentos seguem
para OCR e aprovação humana; respostas declarativas são registradas no item do
checklist. Uma rejeição exige motivo e pode ser solicitada novamente pelo
painel. A coleta só termina quando todos os itens obrigatórios estiverem
aprovados, inclusive quando houver vários documentos simultaneamente em revisão.

### Storage e OCR

- Storage local grava em diretório privado com modo `0600`, chave por
  organização/hash e bloqueio de path traversal.
- R2 usa objeto privado e URL assinada de cinco minutos.
- A rota `GET /media/:id` exige `conversations:read`, escopo da organização,
  `Cache-Control: private` e `nosniff`.
- Downloads de mídia aceitam apenas HTTPS, bloqueiam hosts privados, redirect,
  MIME não permitido e tamanho acima do limite.
- Nenhuma mídia real é versionada; `.data/` está no `.gitignore`.
- OCR roda pela outbox. O mock sugere schemas para RG/CNH e comprovante de
  endereço com confiança zero e `requiresHumanReview=true`.
- O PaddleOCR executa uma inferência por vez fora do event loop. Requisições
  simultâneas do mesmo documento compartilham a execução em andamento, e
  `/health` continua respondendo com os contadores `active` e `queued`.
- O timeout padrão do worker é de dez minutos para comportar PDFs de até dez
  páginas em CPU. Falhas recuperáveis usam backoff específico do OCR, iniciado
  em 60 segundos, antes de chegar a `DEAD_LETTER`.
- Um OCR em `FAILED` pode ser reenfileirado no detalhe do processo. A operação
  aceita apenas documento não revisado, reaproveita o job terminal e registra
  histórico e auditoria `OCR_REQUEUED`.
- Dados extraídos não atualizam cadastros. Após a primeira revisão, outra
  revisão não pode sobrescrever os dados aprovados.

### Fluxo final do colaborador

O painel nunca exige que o colaborador leia ou escreva JSON. Para cada arquivo,
a revisão apresenta o documento privado ao lado dos campos sugeridos, traduzidos
para rótulos de negócio como **Nome completo**, **CPF**, **Datas encontradas** e
**Endereço**. O texto bruto continua disponível em uma seção recolhida para
auditoria, sem ocupar a tarefa principal.

1. **Recebido:** o arquivo foi armazenado e vinculado ao sócio/item correto.
2. **OCR em processamento:** o colaborador aguarda; não há decisão disponível.
3. **Pronto para conferência:** o colaborador compara arquivo e sugestões,
   corrige campos diretamente no formulário e confirma ou rejeita.
4. **Decisão registrada:** documento, responsável, campos corrigidos, motivo e
   checklist são atualizados na mesma operação.

A confiança exibida é apenas um indicador da leitura, nunca uma aprovação
automática. Rejeitar exige uma orientação objetiva para o cliente. Falhas de OCR
mostram a ação de reprocessamento e não liberam aprovação indevida.

### Sincronização do checklist

O checklist societário é recalculado após salvar empresa ou sócio, adicionar ou
remover sócio, enviar ou substituir arquivo, solicitar correção, reenviar,
aprovar documento e aprovar o cadastro. Itens agregados mostram quantos arquivos
foram recebidos e aprovados entre todos os sócios.

- dado preenchido: **Em conferência**;
- dado incompleto: **Pendente/Solicitado**;
- todos os arquivos do tipo recebidos: **Em conferência**;
- algum arquivo rejeitado: **Correção solicitada**, com o motivo;
- todos os arquivos do tipo aprovados: **Aprovado**;
- dados societários aprovados pelo colaborador: **Aprovado**.

Cada item exibe a hora da última atualização, e a tela recarrega o processo
depois de toda mutação para evitar estado visual desatualizado.

Eventos estruturados esperados nos logs:

| Componente | Evento                      | Campos diagnósticos principais                    |
| ---------- | --------------------------- | ------------------------------------------------- |
| OCR        | `ocr.request.received`      | request, MIME, bytes, fila e execuções ativas     |
| OCR        | `ocr.request.completed`     | duração, páginas, confiança e deduplicação        |
| OCR        | `ocr.request.failed`        | duração e tipo interno da exceção                 |
| Worker     | `ocr.document.processing`   | documento, tentativa, timeout, MIME e tamanho     |
| Worker     | `ocr.document.extracted`    | duração, páginas, confiança e tamanho do texto    |
| Worker     | `ocr.document.failed`       | código, tentativa, terminalidade e próximo retry  |
| API        | `payment.process.activated` | pagamento, venda, processo e primeira confirmação |
| API        | `payment.event.duplicate`   | pagamento, status e evento idempotente            |
| API        | `payment.process.locked`    | pagamento, venda e motivo do bloqueio             |
| API        | `process.action.blocked`    | processo, venda e estado do pagamento             |

Os logs nunca incluem bytes, nome do arquivo, texto extraído, CPF ou CNPJ.
Principais códigos operacionais:

| Código                       | Retry | Significado                                  |
| ---------------------------- | ----- | -------------------------------------------- |
| `PADDLEOCR_TIMEOUT`          | sim   | inferência ultrapassou o timeout do worker   |
| `PADDLEOCR_UNAVAILABLE`      | sim   | conexão com o serviço OCR falhou             |
| `PADDLEOCR_HTTP_408/429/5xx` | sim   | serviço respondeu com falha transitória      |
| `PADDLEOCR_HTTP_4xx`         | não   | requisição ou arquivo rejeitado pelo serviço |
| `OCR_STORAGE_UNAVAILABLE`    | sim   | objeto privado não pôde ser lido             |
| `OCR_STORAGE_BODY_MISSING`   | sim   | R2 respondeu sem corpo                       |
| `OCR_INVALID_STORAGE_KEY`    | não   | chave tentou sair da raiz privada            |
| `OCR_MEDIA_NOT_READY`        | sim   | download/storage ainda não concluiu          |
| `OCR_PROVIDER_DISABLED`      | não   | OCR foi desativado por configuração          |

## Configuração

Variáveis adicionadas/necessárias em `.env`:

```dotenv
PUBLIC_APP_URL=http://localhost:3000
PAYMENT_PROVIDER=mock
PAYMENT_DUE_DAYS=7
MOCK_PAYMENT_WEBHOOK_SECRET=troque-por-um-segredo-com-16-ou-mais-caracteres

STORAGE_PROVIDER=local
LOCAL_STORAGE_PATH=.data/documents
MEDIA_MAX_SIZE_BYTES=10485760

OCR_PROVIDER=mock
PADDLEOCR_TIMEOUT_MS=600000
```

Para R2, use `STORAGE_PROVIDER=r2` e configure `R2_ENDPOINT`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` e `R2_BUCKET`. Para Uazapi, configure
`WHATSAPP_PROVIDER=uazapi`, `UAZAPI_BASE_URL`, `UAZAPI_TOKEN`,
`UAZAPI_INSTANCE_ID` e `UAZAPI_WEBHOOK_SECRET`. Segredos nunca entram no bundle
web.

## Endpoints do módulo

Os caminhos abaixo são rotas internas da API. Ao acessá-los pelo Nginx, painel
ou Tunnel, acrescente o prefixo `/api`. A única entrada pública Uazapi é a rota
explicitada acima; o hostname webhook-only não publica os demais endpoints.

```text
POST  /leads/:leadId/proposals
POST  /proposals/:id/send
POST  /proposals/:id/accept
GET   /public/proposals/:token
POST  /public/proposals/:token/accept
POST  /public/payments/mock/:reference/confirm
POST  /webhooks/payments/:provider

GET   /processes
GET   /processes/:id
POST  /leads/:leadId/processes
PATCH /processes/:id
POST  /processes/:id/request-next-document
PATCH /processes/:processId/checklist/:itemId
POST  /processes/:processId/checklist/:itemId/request-again
GET   /documents/unassociated
PATCH /lead-documents/:id/ocr-review
POST  /lead-documents/:id/ocr-retry
GET   /media/:id
```

## Roteiro de demonstração manual

1. Suba PostgreSQL, aplique migrations e seed:

   ```bash
   bun run db:up
   bun run db:deploy
   bun run db:seed
   bun run dev
   ```

2. Entre com `admin@pacec.local` / `pacec-demo-password`.
3. No lead de demonstração, conclua ou registre uma reunião e deixe a etapa em
   **Reunião realizada**.
4. Crie uma proposta, informe escopo/prazo, envie pelo WhatsApp e abra o link
   seguro recebido.
5. Aceite pelo link ou painel. Confirme que existe cobrança pendente, mas ainda
   não existe processo.
6. Abra o checkout da cobrança e clique **Confirmar pagamento mock**. Confirme
   que a proposta ficou paga, o
   processo foi criado uma única vez e o WhatsApp recebeu confirmação seguida
   da solicitação completa de documentos e dados.
7. Responda CPF, estado civil e profissão como texto no formato `campo: valor`.
   Confirme os valores nas notas dos respectivos itens do checklist.
8. Entregue cada imagem/PDF pelo webhook mock/Uazapi, usando na legenda `CNH`,
   `RG` ou `COMPROVANTE DE ENDEREÇO`. Confirme storage privado, checklist
   `UNDER_REVIEW` e job `OCR_PROCESS`.
9. Execute o worker, abra o processo e compare documento/campos sugeridos.
10. Corrija e aprove. Em outro item,
    rejeite com motivo e use **Solicitar novamente**.
11. Envie uma mídia sem legenda enquanto houver mais de um tipo documental
    solicitado, ou use MIME incompatível. Confirme a
    seção **Documentos não associados** e a conversa encaminhada à revisão.
12. Tente abrir `/media/:id` sem sessão, com papel sem permissão ou por outra
    organização; o arquivo não deve ser entregue.

## Validação automatizada

Com o banco de teste em execução:

```bash
bun run db:test:deploy
bun run test:commercial
bun run test:processes
bun run test:whatsapp
bun run test:worker
bun run lint
bun run typecheck
bun run build
```

Os testes cobrem transições, checkout mock estável, confirmação repetida,
criação única de processo após pagamento, associação e não associação de mídia,
storage privado/path traversal e OCR sempre sujeito a revisão humana.

## Limites deliberados

- Nenhum gateway financeiro real é ativado sem credenciais e implementação de
  assinatura/webhook aprovada.
- O provider OCR local não interpreta o arquivo nem fornece orientação jurídica
  ou tributária.
- A classificação automática usa apenas um tipo documental pendente ou uma
  legenda/nome inequívoco. Não existe tentativa heurística de adivinhar
  documento ambíguo fora desse contexto.
- Storage local é apropriado para desenvolvimento de instância única. Produção
  deve usar R2 privado ou outro adapter com garantias equivalentes.

# para limpar os leads do piloto:

rtk docker exec pacec-pilot-postgres psql -U pacec_pilot -d pacec_pilot -v ON_ERROR_STOP=1 -c 'TRUNCATE TABLE "Contact", "ProcessedWebhookEvent", "AuditLog", "Notification" RESTART IDENTITY CASCADE;'

rtk docker exec pacec-pilot-api-1 sh -lc 'find /workspace/.data/documents -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +'

rtk docker exec pacec-pilot-postgres psql -U pacec_pilot -d pacec_pilot -c 'SELECT (SELECT count(_) FROM "Lead") AS leads, (SELECT count(_) FROM "BusinessProcess") AS processos, (SELECT count(_) FROM "LeadDocument") AS documentos, (SELECT count(_) FROM "Conversation") AS conversas;'
