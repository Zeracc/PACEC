# Validação do MVP — captação e onboarding contábil

> Auditoria inicial executada em 6 de agosto de 2026. Este documento distingue
> o que já existia no repositório antes desta entrega das lacunas do fluxo
> ampliado de onboarding. O produto continua em homologação e não deve receber
> dados ou credenciais reais sem aprovação do escritório piloto.

## 1. Estrutura e execução

O PACEC é um monorepo TypeScript gerenciado por Bun Workspaces e Turborepo.

```text
apps/web       Next.js 16 — painel e site institucional
apps/api       NestJS 11 — API, autenticação, webhooks e regras de negócio
apps/worker    Worker Bun — outbox e follow-ups
packages/*     Contratos, Prisma/PostgreSQL, logging, agenda e providers
```

Persistência: PostgreSQL 17 com Prisma 7. A comunicação externa é desacoplada
por contratos. O banco também é usado como fila durável através de
`OutboxMessage`, `FollowUp` e `ProcessedWebhookEvent`; não existe Azure Service
Bus neste repositório.

Execução local documentada:

```powershell
Copy-Item .env.example .env
bun install
bun run db:up
bun run db:deploy
bun run db:seed
bun run dev
```

Painel: `http://localhost:3000`; API: `http://localhost:3001`; Swagger:
`http://localhost:3001/docs`.

## 2. Inventário validado antes das novas implementações

| Área                 | Estado encontrado         | Evidência principal                                                                                                                                                   |
| -------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Webhook Uazapi       | Implementado              | Rota pública protegida por segredo na URL, normalização, persistência durável, retry e idempotência por evento externo                                                |
| Mensagens            | Implementado              | Entrada persistida; saída transacional via outbox; worker com retry, dead letter e status de entrega                                                                  |
| Leads e conversas    | Implementado              | Upsert de contato, conversa ativa, lead por contato/serviço, histórico e isolamento por organização                                                                   |
| Qualificação         | Implementado parcialmente | Máquina persistida coleta atividade, cidade/UF, faturamento, sócios, funcionários, prazo e observações; serviço é escolhido por menu                                  |
| Funil/CRM            | Implementado parcialmente | Pipeline configurável, Kanban, histórico, ganho/perda e responsável; seed possui somente quatro estágios comerciais                                                   |
| Agenda               | Implementado parcialmente | Disponibilidade interna, fuso/expediente, lock transacional contra conflito, confirmação e lembretes; não há hold temporário nem provider ativo de calendário externo |
| Proposta/pagamento   | Implementado para piloto  | Preço versionado, proposta por WhatsApp, aceite e pagamento manual; gateway deliberadamente não implementado                                                          |
| Checklist documental | Fundação implementada     | Requisitos configuráveis por serviço e classificação manual de mídia no detalhe do lead                                                                               |
| Storage privado      | Implementado              | Adapter disabled/R2, chave segregada por organização e URL assinada curta; R2 depende de credenciais                                                                  |
| OCR                  | Apenas contrato/modelo    | Estados e campos existem em `LeadDocument`, mas não há provider nem processamento                                                                                     |
| Processo de abertura | Não implementado          | Não existem entidade, rotas ou telas de processo, responsável, prazo, pendências e histórico operacional                                                              |
| Follow-ups           | Implementado parcialmente | Cadência genérica e lembretes de reunião idempotentes; faltam regras explícitas para proposta, pagamento, documento e processo parado                                 |
| Dashboard/painel     | Implementado parcialmente | Leads, conversas, funil, agenda, vendas, documentos do lead e saúde da automação; faltam processos, OCR e métricas documentais                                        |

## 3. Falhas e lacunas confirmadas

### Prioridade bloqueante para o fluxo ampliado

1. Uma venda não cria um processo operacional de abertura.
2. O checklist é uma configuração de serviço, não uma cópia rastreável por
   processo; portanto não possui pendência atual, responsável, prazo ou
   histórico próprio.
3. Mídia recebida interrompe a automação e depende de classificação manual; ela
   não é associada à única pendência documental solicitada.
4. OCR não é executado, nem mesmo por provider local/mock, e não há revisão dos
   campos sugeridos.

### Prioridade alta

1. A triagem não pergunta explicitamente o nome quando o provider não o
   fornece; o nome só pode vir do perfil do WhatsApp.
2. Os dez estágios operacionais solicitados não estão presentes no seed do
   funil e mudanças manuais aceitam qualquer estágio do mesmo pipeline.
3. Horários apresentados não criam uma reserva temporária. O lock no momento da
   confirmação impede duplicidade definitiva, mas dois contatos podem receber
   a mesma opção simultaneamente.
4. Não existem regras próprias de follow-up para qualificação abandonada,
   ausência, proposta, pagamento, documentos e processo parado.
5. Dashboard e navegação não expõem processos, pendências ou revisão de OCR.

### Dependências externas, não corrigíveis apenas no código

- Docker CLI está instalado, mas o daemon do Docker Desktop não está disponível
  nesta máquina; PostgreSQL não respondeu nas portas 5432 e 5433. Por isso os
  testes de integração com banco não puderam ser repetidos nesta auditoria.
- Uazapi real, R2 e calendário externo dependem de credenciais e autorização.
- O fornecedor real de OCR, a região de processamento, consentimento, retenção
  e limites de confiança precisam de decisão do piloto. O desenvolvimento deve
  usar somente o provider local/mock até essas decisões.

## 4. Verificações executadas na linha de base

| Verificação                                                 | Resultado                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| `bun --version`                                             | 1.3.14                                                                   |
| `bun run format:check`                                      | Aprovado                                                                 |
| `bun run check`                                             | Aprovado: lint, TypeScript e build de 10 pacotes; Next.js gerou 17 rotas |
| `bun run test:platform`                                     | 5 testes aprovados                                                       |
| `bun test packages/scheduling/src/index.test.ts`            | 2 testes aprovados                                                       |
| testes unitários dos providers WhatsApp no diretório da API | 13 testes aprovados                                                      |
| `bun run db:up`                                             | Bloqueado: daemon Docker indisponível                                    |
| portas PostgreSQL 5432/5433                                 | Indisponíveis                                                            |

Observação: executar os testes NestJS diretamente a partir da raiz não carrega
o `tsconfig` da aplicação e causa erro de decorators. A execução correta é pelo
script do workspace ou com diretório de trabalho `apps/api`.

## 5. Variáveis de ambiente

### Obrigatórias para a execução local

```dotenv
NODE_ENV=development
DATABASE_URL=postgresql://pacec:pacec@localhost:5432/pacec?schema=public
JWT_SECRET=uma-chave-com-pelo-menos-32-caracteres
NEXT_PUBLIC_API_URL=http://localhost:3001
WHATSAPP_PROVIDER=mock
MOCK_WHATSAPP_WEBHOOK_SECRET=um-segredo-local-com-16-caracteres
```

### Testes de integração

```dotenv
TEST_DATABASE_URL=postgresql://pacec:pacec@localhost:5433/pacec_test?schema=public
```

### Opcionais por adapter

- Uazapi: `UAZAPI_BASE_URL`, `UAZAPI_TOKEN`, `UAZAPI_INSTANCE_ID`,
  `UAZAPI_WEBHOOK_SECRET`, `UAZAPI_TIMEOUT_MS`, `UAZAPI_MAX_RETRIES`.
- Secrets persistidos: `ENCRYPTION_KEY` com 32 bytes em base64.
- R2: `STORAGE_PROVIDER=r2`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
- Worker: `WORKER_POLL_INTERVAL_MS`, `WORKER_HEALTH_FILE`.

Valores reais jamais devem ser versionados ou expostos como `NEXT_PUBLIC_*`.

## 6. Teste manual ponta a ponta

Após restaurar o Docker e usar apenas dados fictícios:

1. Execute `bun run db:up`, `bun run db:deploy`, `bun run db:seed` e
   `bun run dev`.
2. Entre no painel com o usuário de demonstração documentado no `README`.
3. Confirme em **Configurações** o serviço “Abertura de empresa”, preço,
   expediente e checklist.
4. Envie ao endpoint Uazapi de webhook um evento fictício com identificador
   único; repita exatamente o evento e confirme que existe uma única mensagem.
5. Responda ao menu e percorra cada pergunta da qualificação. Confira o lead em
   **Leads**, a conversa em **Conversas** e o histórico no detalhe.
6. Escolha um horário; confirme que a mesma faixa não pode ser reservada por
   outro lead, que a confirmação é enfileirada e que a reunião aparece em
   **Agenda**.
7. Crie e envie uma proposta, registre aceite e pagamento. Confira a criação do
   processo de abertura e seu checklist instanciado.
8. Solicite o próximo documento e envie uma única mídia pelo webhook. Confirme
   a associação à pendência ativa e a criação assíncrona do pedido de OCR.
9. Aguarde o worker, abra o processo e revise os campos sugeridos. Corrija-os e
   aprove ou rejeite o documento; nunca aceite sugestão automaticamente.
10. Confira as pendências/follow-ups e os indicadores de documentos e processos
    parados no dashboard.
11. Para homologar Uazapi/R2 reais, use separadamente os 18 cenários de
    `docs/pilot-homologation.md` e registre evidências.

## 7. Backlog priorizado após a auditoria

Esta seção registra a priorização feita **antes** da implementação. Os itens
concluídos nesta entrega estão consolidados na seção 9; dependências externas
permanecem abertas.

### P0 — completar o demo sem serviço externo

- instanciar processo e checklist no aceite/pagamento;
- controlar pendência documental ativa e associar mídia de forma determinística;
- executar OCR local/mock assíncrono e exigir revisão humana;
- expor lista/detalhe de processos e métricas operacionais;
- adicionar testes das novas regras e manter idempotência multi-tenant.

### P1 — confiabilidade operacional

- criar reserva temporária de agenda com expiração;
- alinhar o funil padrão aos dez estados operacionais e validar transições;
- adicionar nome ao roteiro mínimo quando ausente;
- criar regras idempotentes e intervalos centralizados dos follow-ups faltantes.

### P2 — homologação externa

- implementar o adapter do calendário escolhido e testar create/update/cancel;
- escolher e implementar OCR real após aprovação de LGPD e fornecedor;
- homologar Uazapi e R2 em ambiente isolado;
- integrar gateway de pagamento somente se exigido pelo piloto.

## 8. Decisões técnicas

1. Preservar o monólito modular, PostgreSQL como fila durável e os contratos
   `@pacec/*`; nenhuma infraestrutura nova será adicionada.
2. Reutilizar `LeadDocument` e `ServiceDocumentRequirement`, estendendo-os para
   o processo em vez de criar uma segunda pilha documental incompatível.
3. Criar snapshot dos requisitos no momento de abertura do processo para que
   alterações futuras do serviço não mudem processos em andamento.
4. Associar mídia somente quando houver exatamente uma pendência solicitada e
   ativa. Qualquer ambiguidade continua exigindo intervenção humana.
5. OCR será assíncrono, idempotente e local/mock por padrão. O resultado será
   sempre sugestão pendente de revisão.
6. Manter a agenda interna como provider funcional do piloto e deixar adapters
   externos opcionais por ambiente.
7. Preservar todas as alterações locais anteriores à auditoria; nenhuma delas
   faz parte desta correção, salvo quando um arquivo compartilhado precisar ser
   estendido de forma compatível.

## 9. Resultado da implementação após a auditoria

Foram incluídas somente as lacunas confirmadas:

- processo de abertura, checklist instanciado, responsável, status, prazos,
  observações e histórico;
- criação idempotente do processo no aceite e recuperação no pagamento;
- solicitação sequencial e associação determinística da mídia à pendência;
- `OcrProvider` local/mock, processamento pela outbox e revisão/correção humana;
- rotas e telas de lista/detalhe de processos e revisão de OCR;
- indicadores de documentos pendentes e processos sem atividade;
- coleta explícita do nome e dez estágios no funil padrão;
- validação contra salto manual de etapas obrigatórias;
- follow-ups centralizados para abandono de qualificação, ausência, proposta,
  pagamento e documento pendente;
- correção da comparação entre nome e UUID em `eligibleStages`.

Validações adicionais executadas:

| Verificação                                            | Resultado                                              |
| ------------------------------------------------------ | ------------------------------------------------------ |
| `prisma format`, `prisma validate` e geração do client | Aprovado                                               |
| `bun run typecheck`                                    | Aprovado                                               |
| `bun run lint`                                         | Aprovado                                               |
| `bun run check`                                        | Aprovado; build web gerou 18 rotas                     |
| `bun run format:check`                                 | Aprovado                                               |
| `bun run test:processes`                               | 6 testes aprovados (transições, associação e OCR mock) |
| testes unitários dos providers WhatsApp                | 13 aprovados                                           |
| `bun run test:platform`                                | 5 aprovados                                            |
| testes do calendário de negócio                        | 2 aprovados                                            |
| `docker compose config --quiet`                        | Aprovado                                               |

Continuam externos ou deliberadamente pendentes: homologação Uazapi/R2 com
credenciais reais, provider real de OCR e adapter de calendário externo. O
Docker foi restaurado posteriormente; as migrations e os testes de integração
PostgreSQL passaram. A agenda interna já revalida conflito sob lock transacional
e, se perder a disputa, oferece novos horários; por isso não foi adicionada uma
segunda infraestrutura de reserva.

## 10. Controles adicionais do piloto Uazapi

Após a restauração do Docker, foram adicionados e validados controles de risco
para o piloto com provider Uazapi:

- histórico imutável de opt-in e revogação, com fonte, evidência, categorias,
  data e usuário registrador quando administrativo;
- opt-in de serviço automático quando o próprio contato inicia a conversa e
  reativação após opt-out somente pela palavra `INICIAR` ou registro
  administrativo documentado;
- gate central no worker para impedir qualquer chamada à Uazapi sem
  consentimento ativo ou sem mensagem recebida nas últimas 24 horas;
- circuit breaker persistente por instância, usando falhas de entrega e opt-outs
  como sinais locais de qualidade, com cooldown, sonda única e reset auditável;
- métricas e reset no painel de configurações;
- migrations aplicadas nos bancos local e de testes.

A Uazapi permanece uma dependência não oficial. Estes controles reduzem a
exposição operacional, mas não representam garantia contra decisões externas
do WhatsApp.
