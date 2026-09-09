# Plano de Desenvolvimento do MVP

> **Documento histórico de planejamento.** Estados, comandos, rotas e cenários
> deste arquivo registram a intenção original e podem não representar a
> implementação atual. Não o use para operar Docker, Cloudflare Tunnel, backup
> ou Uazapi. A fonte executável é o
> [runbook operacional canônico](operations-runbook.md); o contrato atual da
> integração está em [uazapi.md](uazapi.md).

## Automação Comercial para Escritórios Contábeis

**Versão:** 1.0  
**Status:** Aprovado para desenvolvimento  
**Stack:** TypeScript, Next.js, NestJS, PostgreSQL e Prisma  
**Arquitetura:** Monólito modular orientado a eventos  
**Estratégia:** Entregas verticais e incrementais

---

# 1. Objetivo deste documento

Este documento transforma a arquitetura técnica aprovada em um backlog de desenvolvimento.

O planejamento está organizado em:

- Épicos;
- Histórias de usuário;
- Critérios de aceite;
- Tarefas técnicas;
- Dependências;
- Prioridades;
- Ordem recomendada de execução;
- Critérios de conclusão do MVP.

O objetivo não será desenvolver todos os módulos isoladamente para somente depois integrá-los.

A implementação deverá evoluir em fluxos verticais completos.

Exemplo:

```text
Webhook recebido
    ↓
Mensagem normalizada
    ↓
Contato criado
    ↓
Conversa criada
    ↓
Mensagem persistida
    ↓
Resposta registrada
    ↓
Worker envia mensagem
    ↓
Painel exibe a conversa
```

Essa abordagem permitirá validar o funcionamento real da aplicação desde as primeiras etapas.

---

# 2. Estratégia de priorização

As funcionalidades serão classificadas em quatro níveis.

## P0 — Obrigatório para o MVP

Sem essa funcionalidade, o produto não poderá operar.

## P1 — Importante para validação comercial

A funcionalidade não impede o funcionamento técnico, mas é necessária para o escritório utilizar o produto corretamente.

## P2 — Melhoria operacional

Melhora a experiência e reduz trabalho manual, mas poderá ser concluída após o fluxo principal.

## P3 — Evolução futura

Não será incluída no primeiro MVP.

---

# 3. Visão dos épicos

| Código | Épico                            | Prioridade |
| ------ | -------------------------------- | ---------: |
| EP-01  | Fundação do projeto              |         P0 |
| EP-02  | Banco de dados e persistência    |         P0 |
| EP-03  | Autenticação e organizações      |         P0 |
| EP-04  | Integração com WhatsApp          |         P0 |
| EP-05  | Contatos, conversas e mensagens  |         P0 |
| EP-06  | Motor de qualificação            |         P0 |
| EP-07  | Gestão de leads e funil          |         P0 |
| EP-08  | Atendimento humano               |         P0 |
| EP-09  | Acompanhamentos automáticos      |         P0 |
| EP-10  | Painel e experiência operacional |         P1 |
| EP-11  | Dashboard e indicadores          |         P1 |
| EP-12  | Arquivos e anexos                |         P1 |
| EP-13  | Segurança, LGPD e auditoria      |         P0 |
| EP-14  | Observabilidade e resiliência    |         P0 |
| EP-15  | Infraestrutura e deploy          |         P0 |
| EP-16  | Homologação do cliente piloto    |         P0 |

---

# 4. EP-01 — Fundação do projeto

## Objetivo

Criar a base estrutural do sistema, com padrões compartilhados, qualidade de código e separação entre aplicações.

## História US-001 — Criar o monorepo

**Como desenvolvedor**, quero um monorepo organizado para compartilhar contratos, configurações e componentes entre frontend, backend e worker.

### Critérios de aceite

- Existência das aplicações `web`, `api` e `worker`;
- Existência dos pacotes compartilhados;
- Instalação centralizada das dependências;
- Scripts executáveis a partir da raiz;
- TypeScript configurado em todos os projetos;
- Builds independentes;
- Imports internos utilizando aliases;
- Nenhuma aplicação importando arquivos internos de outra aplicação.

### Tarefas técnicas

- Inicializar o repositório;
- Configurar Bun Workspaces;
- Adicionar Turborepo;
- Criar `apps/web`;
- Criar `apps/api`;
- Criar `apps/worker`;
- Criar `packages/contracts`;
- Criar `packages/database`;
- Criar `packages/logger`;
- Criar `packages/config`;
- Criar `packages/ui`;
- Criar `packages/eslint-config`;
- Criar `packages/typescript-config`;
- Configurar aliases;
- Configurar scripts de desenvolvimento;
- Configurar scripts de build;
- Configurar script geral de validação.

---

## História US-002 — Padronizar a qualidade do código

**Como equipe técnica**, quero padrões automatizados para reduzir inconsistências e erros durante o desenvolvimento.

### Critérios de aceite

- Lint disponível em todo o repositório;
- Formatação padronizada;
- Type check executável;
- Commits seguindo Conventional Commits;
- Hooks locais funcionando;
- Código com erro de lint ou tipagem não sendo aceito pelo pipeline.

### Tarefas técnicas

- Configurar ESLint;
- Configurar Prettier;
- Configurar Husky;
- Configurar lint-staged;
- Configurar Commitlint;
- Criar `.editorconfig`;
- Criar convenções de nomenclatura;
- Criar padrão de imports;
- Criar documentação de contribuição.

---

## História US-003 — Gerenciar configurações e variáveis de ambiente

**Como desenvolvedor**, quero validar as configurações ao iniciar a aplicação para evitar falhas silenciosas em produção.

### Critérios de aceite

- Cada aplicação possuir seu schema de ambiente;
- Aplicação não iniciar com variáveis obrigatórias ausentes;
- Secrets não serem exibidos nos logs;
- Existência de `.env.example`;
- Configurações centralizadas;
- Separação entre desenvolvimento, homologação e produção.

### Tarefas técnicas

- Criar schemas Zod;
- Criar módulo de configuração da API;
- Criar configuração do frontend;
- Criar configuração do worker;
- Criar `.env.example`;
- Documentar todas as variáveis;
- Implementar mascaramento de secrets.

---

# 5. EP-02 — Banco de dados e persistência

## Objetivo

Implementar a persistência do sistema com suporte a múltiplas organizações, migrações e transações.

## História US-004 — Configurar PostgreSQL e Prisma

**Como desenvolvedor**, quero acessar o PostgreSQL de forma tipada e versionada.

### Critérios de aceite

- PostgreSQL executando localmente;
- Prisma conectado;
- Migrações versionadas;
- Seed executável;
- Banco de testes separado;
- Prisma Client compartilhado entre API e worker;
- Conexões encerradas corretamente.

### Tarefas técnicas

- Configurar PostgreSQL no Docker Compose;
- Instalar Prisma;
- Criar `schema.prisma`;
- Criar pacote `database`;
- Configurar migrations;
- Criar seed;
- Configurar banco de testes;
- Criar script de reset local.

---

## História US-005 — Criar o modelo inicial de dados

**Como sistema**, quero armazenar organizações, usuários, contatos, leads, conversas e mensagens.

### Entidades iniciais

- Organization;
- User;
- Session;
- WhatsAppInstance;
- Contact;
- Service;
- Pipeline;
- PipelineStage;
- Lead;
- LeadQualification;
- Conversation;
- Message;
- MessageMedia;
- FollowUp;
- OutboxMessage;
- ProcessedWebhookEvent;
- AuditLog.

### Critérios de aceite

- Todas as entidades comerciais possuírem `organizationId`;
- Relacionamentos definidos;
- Constraints de unicidade configuradas;
- Índices criados;
- Datas armazenadas em UTC;
- Identificadores UUID;
- Telefones normalizados;
- Migrations executadas com sucesso.

### Índices prioritários

```text
Contact:
  organizationId + phone

Message:
  organizationId + providerMessageId
  conversationId + createdAt

Conversation:
  organizationId + lastMessageAt
  assignedUserId + status

Lead:
  organizationId + pipelineStageId
  organizationId + ownerId
  organizationId + status
  nextActionAt

FollowUp:
  status + scheduledAt

OutboxMessage:
  status + availableAt

ProcessedWebhookEvent:
  provider + externalEventId
```

---

## História US-006 — Criar abstrações de repositório

**Como aplicação**, quero acessar agregados importantes sem depender diretamente do Prisma.

### Repositórios prioritários

- OrganizationRepository;
- UserRepository;
- ContactRepository;
- LeadRepository;
- ConversationRepository;
- MessageRepository;
- FollowUpRepository;
- OutboxRepository;
- ProcessedWebhookRepository.

### Critérios de aceite

- Casos de uso não utilizarem Prisma diretamente;
- Implementações localizadas na infraestrutura;
- Transações suportadas;
- Repositórios testados com PostgreSQL;
- Filtros por organização obrigatórios.

---

# 6. EP-03 — Autenticação e organizações

## Objetivo

Garantir acesso seguro e isolamento entre escritórios.

## História US-007 — Autenticar usuário

**Como usuário**, quero acessar o painel com e-mail e senha.

### Critérios de aceite

- Login com e-mail e senha;
- Senha armazenada com hash seguro;
- Access token de curta duração;
- Refresh token rotativo;
- Logout revogando a sessão;
- Mensagens de erro sem revelar se o e-mail existe;
- Registro de último acesso.

### Tarefas técnicas

- Criar módulo `auth`;
- Criar `LoginUseCase`;
- Criar `RefreshSessionUseCase`;
- Criar `LogoutUseCase`;
- Configurar hash de senha;
- Criar guard de autenticação;
- Criar endpoint `/auth/me`;
- Implementar cookies seguros;
- Criar testes de autenticação.

---

## História US-008 — Controlar permissões

**Como administrador**, quero controlar quais ações cada perfil pode executar.

### Papéis iniciais

- OWNER;
- ADMIN;
- MANAGER;
- AGENT;
- VIEWER.

### Critérios de aceite

- Rotas protegidas por permissão;
- Ações administrativas restritas;
- Usuário não acessar outra organização;
- Agente poder operar conversas e leads;
- Viewer possuir acesso somente de leitura;
- Tentativas negadas serem registradas.

### Tarefas técnicas

- Criar decorator de permissões;
- Criar guard de autorização;
- Criar matriz de permissões;
- Criar `CurrentUser`;
- Criar `OrganizationContext`;
- Implementar testes de isolamento multi-tenant.

---

## História US-009 — Gerenciar usuários da organização

**Como administrador**, quero cadastrar e desativar membros da equipe.

### Critérios de aceite

- Listagem de usuários;
- Criação de usuário;
- Alteração de nome e papel;
- Desativação;
- Usuário desativado não conseguir autenticar;
- Auditoria das alterações.

---

# 7. EP-04 — Integração com WhatsApp

## Objetivo

Receber e enviar mensagens sem acoplar o domínio a um fornecedor específico.

## História US-010 — Criar contrato do provedor

**Como aplicação**, quero utilizar uma interface genérica para diferentes provedores de WhatsApp.

### Interface inicial

```typescript
export interface WhatsAppProvider {
  sendText(input: SendTextInput): Promise<SendMessageResult>;
  sendMedia(input: SendMediaInput): Promise<SendMessageResult>;
  getMedia(input: GetMediaInput): Promise<MediaResult>;
  normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent>;
  verifyWebhook(input: VerifyWebhookInput): Promise<boolean>;
}
```

### Critérios de aceite

- Domínio sem referências à Uazapi;
- Contratos internos normalizados;
- Implementação mock disponível;
- Provider selecionado por configuração;
- Testes de contrato executáveis.

---

## História US-011 — Implementar adapter da Uazapi

**Como organização**, quero conectar uma instância da Uazapi ao sistema.

### Critérios de aceite

- Envio de texto funcionando;
- Recebimento de webhook funcionando;
- Identificador externo armazenado;
- Erros normalizados;
- Timeout configurado;
- Retry apenas em erros recuperáveis;
- Credenciais protegidas;
- Logs sem tokens.

### Tarefas técnicas

- Criar `UazapiWhatsAppProvider`;
- Criar cliente HTTP;
- Criar interceptors de log;
- Mapear códigos de erro;
- Configurar timeout;
- Criar mock do provedor;
- Criar testes de integração;
- Documentar configuração da instância.

---

## História US-012 — Receber webhooks

**Como sistema**, quero receber mensagens e eventos enviados pelo provedor.

### Critérios de aceite

- Endpoint público por instância;
- Validação de segredo;
- Payload validado;
- Eventos normalizados;
- Resposta HTTP rápida;
- Falhas de processamento não exigirem espera do provedor;
- Eventos desconhecidos serem registrados;
- Payload original ser armazenado somente quando necessário.

### Eventos iniciais

- Mensagem recebida;
- Mensagem enviada;
- Mensagem entregue;
- Mensagem lida;
- Falha no envio;
- Atualização da conexão da instância.

---

## História US-013 — Garantir idempotência

**Como sistema**, quero ignorar eventos duplicados para evitar ações duplicadas.

### Critérios de aceite

- Evento externo possuir chave única;
- Webhook repetido não criar duas mensagens;
- Webhook repetido não avançar o fluxo novamente;
- Webhook repetido não gerar nova resposta;
- Concorrência tratada por constraint no banco;
- Duplicidades registradas em métrica.

---

# 8. EP-05 — Contatos, conversas e mensagens

## Objetivo

Implementar o núcleo de comunicação do produto.

## História US-014 — Criar ou atualizar contato

**Como sistema**, quero identificar o contato pelo telefone recebido no WhatsApp.

### Critérios de aceite

- Telefone normalizado;
- Contato existente reutilizado;
- Novo contato criado quando necessário;
- Nome atualizado sem perder informações manuais;
- Contato isolado por organização;
- Opt-out respeitado.

---

## História US-015 — Criar ou recuperar conversa ativa

**Como sistema**, quero relacionar cada mensagem a uma conversa.

### Critérios de aceite

- Conversa ativa localizada;
- Nova conversa criada quando necessário;
- Última interação atualizada;
- Instância do WhatsApp registrada;
- Conversa associada ao contato;
- Conversa associada ao lead quando existir.

---

## História US-016 — Persistir mensagens recebidas

**Como atendente**, quero visualizar todas as mensagens recebidas pelo contato.

### Critérios de aceite

- Conteúdo armazenado;
- Direção `INBOUND`;
- Tipo da mensagem armazenado;
- Identificador do provedor armazenado;
- Horário do provedor preservado;
- Mensagem duplicada rejeitada;
- Conversa atualizada;
- Painel notificado.

---

## História US-017 — Enviar mensagens manuais

**Como atendente**, quero responder ao contato pelo painel.

### Critérios de aceite

- Mensagem digitada no painel;
- Mensagem registrada antes do envio;
- Item criado na outbox;
- Worker realizar o envio;
- Status atualizado;
- Falhas exibidas no painel;
- Reenvio disponível em falhas recuperáveis;
- Usuário responsável registrado.

---

## História US-018 — Implementar Transactional Outbox

**Como sistema**, quero garantir consistência entre banco e envio externo.

### Critérios de aceite

- Mensagem e item da outbox salvos na mesma transação;
- Worker buscar somente itens elegíveis;
- Lock impedir processamento duplicado;
- Status atualizado em cada tentativa;
- Retry com backoff;
- Limite de tentativas;
- Falha permanente enviada para dead letter;
- Operação idempotente.

---

# 9. EP-06 — Motor de qualificação

## Objetivo

Conduzir a coleta estruturada de informações do lead.

## História US-019 — Criar serviços configuráveis

**Como administrador**, quero definir quais serviços poderão ser selecionados no atendimento.

### Serviço inicial

```text
Abertura de empresa
```

### Campos coletados

- Atividade;
- Cidade;
- Estado;
- Faturamento mensal estimado;
- Quantidade de sócios;
- Existência de funcionários;
- Prazo para abertura;
- Observações.

### Critérios de aceite

- Serviço possuir nome, descrição e status;
- Serviços inativos não aparecerem na seleção;
- Lead relacionado ao serviço escolhido;
- Arquitetura permitir outros serviços futuramente.

---

## História US-020 — Criar máquina de estados

**Como sistema**, quero conduzir a conversa por estados previsíveis.

### Estados iniciais

```text
NEW
AWAITING_SERVICE
AWAITING_ACTIVITY
AWAITING_CITY
AWAITING_REVENUE
AWAITING_PARTNERS
AWAITING_EMPLOYEES
AWAITING_DEADLINE
QUALIFIED
WAITING_HUMAN
PAUSED
CLOSED
```

### Critérios de aceite

- Cada estado possuir handler próprio;
- Transições validadas;
- Estado persistido;
- Reprocessamento não repetir perguntas;
- Falha não corromper o fluxo;
- Estado anterior disponível para auditoria.

---

## História US-021 — Implementar fluxo de abertura de empresa

**Como interessado**, quero informar os dados necessários sem preencher um formulário complexo.

### Fluxo inicial

1. Saudação;
2. Identificação do serviço;
3. Atividade;
4. Cidade e estado;
5. Faturamento estimado;
6. Quantidade de sócios;
7. Existência de funcionários;
8. Prazo;
9. Confirmação;
10. Transferência para atendimento.

### Critérios de aceite

- Uma pergunta por etapa;
- Resposta validada;
- Dado armazenado no lead;
- Resposta inválida produzir orientação;
- Usuário poder corrigir uma informação;
- Finalização marcar o lead como qualificado;
- Responsável receber indicação de novo lead qualificado.

---

## História US-022 — Criar templates de mensagens

**Como administrador**, quero mensagens padronizadas com dados dinâmicos.

### Critérios de aceite

- Templates identificados por código;
- Suporte a variáveis;
- Validação de variáveis ausentes;
- Versionamento;
- Template padrão por organização;
- Fallback disponível;
- Factory responsável pela construção.

---

## História US-023 — Tratar respostas inválidas

**Como sistema**, quero tratar respostas inesperadas sem prender o usuário no fluxo.

### Critérios de aceite

- Respostas comuns interpretadas;
- Campo solicitado novamente quando inválido;
- Contador de falhas por estado;
- Após o limite, conversa transferida para humano;
- Mensagem original preservada;
- Motivo da transferência registrado.

---

# 10. EP-07 — Gestão de leads e funil

## Objetivo

Organizar comercialmente os contatos capturados.

## História US-024 — Criar lead automaticamente

**Como sistema**, quero criar um lead quando um novo interessado iniciar uma conversa comercial.

### Critérios de aceite

- Um contato não gerar múltiplos leads ativos para o mesmo serviço sem regra específica;
- Origem registrada como WhatsApp;
- Etapa inicial definida;
- Lead associado à conversa;
- Data de criação registrada;
- Evento `LeadCreated` emitido.

---

## História US-025 — Visualizar lista de leads

**Como atendente**, quero consultar e filtrar os leads.

### Filtros

- Nome;
- Telefone;
- Serviço;
- Etapa;
- Responsável;
- Status;
- Origem;
- Período;
- Automação ativa ou pausada;
- Próxima ação.

### Critérios de aceite

- Paginação;
- Ordenação;
- Filtros combináveis;
- Busca por nome ou telefone;
- Performance adequada;
- Isolamento por organização.

---

## História US-026 — Movimentar lead no funil

**Como atendente**, quero mudar a etapa do lead de acordo com o andamento da negociação.

### Critérios de aceite

- Transições validadas no backend;
- Alteração registrada;
- Usuário responsável registrado;
- Histórico preservado;
- Eventos emitidos;
- Automações reagirem à mudança.

---

## História US-027 — Marcar lead como ganho ou perdido

**Como atendente**, quero finalizar a oportunidade comercial.

### Critérios de aceite

- Lead ganho registrar data de conversão;
- Lead perdido exigir motivo;
- Follow-ups pendentes cancelados;
- Automação encerrada;
- Conversa poder continuar manualmente;
- Dashboard atualizado;
- Auditoria registrada.

---

## História US-028 — Atribuir responsável

**Como gestor**, quero definir quem será responsável pelo lead.

### Critérios de aceite

- Apenas usuários ativos da organização;
- Alteração visível na conversa;
- Histórico de atribuições;
- Notificação interna;
- Filtro por responsável.

---

# 11. EP-08 — Atendimento humano

## Objetivo

Permitir que a equipe assuma o atendimento sem competir com a automação.

## História US-029 — Assumir conversa

**Como atendente**, quero assumir uma conversa que estava sendo tratada pela automação.

### Critérios de aceite

- Responsável associado à conversa;
- Automação pausada;
- Estado alterado para atendimento humano;
- Outros atendentes visualizarem quem assumiu;
- Ação auditada;
- Follow-ups automáticos suspensos.

---

## História US-030 — Pausar e retomar automação

**Como atendente**, quero controlar a execução do fluxo automático.

### Critérios de aceite

- Pausa imediata;
- Motivo opcional;
- Data e usuário registrados;
- Automação não enviar mensagens durante a pausa;
- Retomada continuar de um estado válido;
- Interface indicar claramente o status.

---

## História US-031 — Registrar anotações internas

**Como atendente**, quero registrar informações que não serão enviadas ao cliente.

### Critérios de aceite

- Nota diferenciada visualmente;
- Nota não enviada ao WhatsApp;
- Autor e data registrados;
- Edição restrita;
- Histórico preservado.

---

## História US-032 — Solicitar atendimento humano automaticamente

**Como sistema**, quero encaminhar conversas que não possam ser tratadas automaticamente.

### Gatilhos

- Pedido explícito do usuário;
- Repetidas respostas inválidas;
- Falha técnica;
- Mensagem não suportada;
- Lead qualificado;
- Palavra-chave prioritária.

### Critérios de aceite

- Automação pausada;
- Conversa sinalizada;
- Motivo registrado;
- Responsável ou fila definida;
- Painel destacar a pendência.

---

# 12. EP-09 — Acompanhamentos automáticos

## Objetivo

Evitar que leads qualificados sejam esquecidos.

## História US-033 — Configurar sequência de follow-up

**Como administrador**, quero configurar os acompanhamentos de leads sem resposta.

### Configuração inicial

- Follow-up 1;
- Follow-up 2;
- Follow-up final;
- Intervalo de cada etapa;
- Template utilizado;
- Etapas elegíveis.

### Critérios de aceite

- Sequência configurável;
- Templates vinculados;
- Organização possuir sua própria configuração;
- Possibilidade de ativar ou desativar;
- Alterações não afetarem jobs já executados.

---

## História US-034 — Agendar acompanhamento

**Como sistema**, quero criar o próximo acompanhamento após uma ação comercial.

### Critérios de aceite

- Data calculada corretamente;
- Fuso horário da organização considerado;
- Job persistido;
- Duplicidades evitadas;
- Lead possuir próxima ação;
- Conversa relacionada.

---

## História US-035 — Executar acompanhamento

**Como sistema**, quero enviar mensagens de acompanhamento no momento correto.

### Critérios de aceite

- Worker localizar jobs vencidos;
- Lock impedir duplicidade;
- Condições revalidadas antes do envio;
- Mensagem enviada via outbox;
- Próxima etapa agendada;
- Resultado registrado;
- Falha executar retry.

---

## História US-036 — Cancelar acompanhamento automaticamente

**Como sistema**, quero cancelar os acompanhamentos quando eles deixarem de ser necessários.

### Gatilhos de cancelamento

- Contato respondeu;
- Lead ganho;
- Lead perdido;
- Automação pausada;
- Opt-out;
- Conversa encerrada;
- Atendimento assumido.

### Critérios de aceite

- Jobs pendentes cancelados;
- Job em processamento revalidar o estado;
- Motivo registrado;
- Nenhuma mensagem posterior enviada.

---

## História US-037 — Gerenciar dead letter

**Como operador**, quero visualizar mensagens que falharam permanentemente.

### Critérios de aceite

- Falha permanente registrada;
- Motivo técnico armazenado;
- Payload sensível protegido;
- Possibilidade de reprocessamento manual;
- Reprocessamento auditado;
- Indicador no painel.

---

# 13. EP-10 — Painel e experiência operacional

## Objetivo

Criar a interface principal utilizada pelo escritório.

## História US-038 — Criar layout autenticado

**Como usuário**, quero navegar pelas funcionalidades do sistema.

### Navegação

- Visão geral;
- Conversas;
- Leads;
- Funil;
- Acompanhamentos;
- Contatos;
- Equipe;
- Configurações.

### Critérios de aceite

- Menu responsivo;
- Permissões refletidas na interface;
- Identificação da organização;
- Perfil do usuário;
- Logout;
- Estados de carregamento;
- Tratamento de erros.

---

## História US-039 — Criar tela de conversas

**Como atendente**, quero visualizar e responder conversas em uma única tela.

### Estrutura

```text
Lista de conversas
        +
Histórico da conversa
        +
Dados comerciais do lead
```

### Critérios de aceite

- Lista ordenada pela última interação;
- Busca;
- Filtros;
- Mensagens exibidas cronologicamente;
- Indicador de mensagens não lidas;
- Campo para envio;
- Exibição dos dados do lead;
- Botão para assumir;
- Botão para pausar automação;
- Indicador de falha de envio;
- Atualização em tempo quase real.

---

## História US-040 — Criar tela de leads

**Como gestor**, quero visualizar todos os leads em formato de tabela.

### Critérios de aceite

- Filtros;
- Paginação;
- Ordenação;
- Acesso ao detalhe;
- Alteração de responsável;
- Alteração de etapa;
- Estado da automação;
- Próxima ação.

---

## História US-041 — Criar funil Kanban

**Como gestor**, quero visualizar os leads por etapa.

### Critérios de aceite

- Colunas por etapa;
- Cards resumidos;
- Quantidade por coluna;
- Arrastar e soltar;
- Validação no backend;
- Tratamento de transição inválida;
- Atualização otimista com rollback;
- Filtros por responsável e serviço.

---

## História US-042 — Criar detalhe do lead

**Como atendente**, quero consultar todas as informações comerciais em uma única tela.

### Informações

- Contato;
- Serviço;
- Qualificação;
- Responsável;
- Etapa;
- Histórico;
- Conversa;
- Follow-ups;
- Anotações;
- Motivo de perda;
- Datas importantes.

---

# 14. EP-11 — Dashboard e indicadores

## Objetivo

Exibir informações simples para acompanhamento do processo comercial.

## História US-043 — Criar resumo operacional

**Como gestor**, quero visualizar as principais pendências.

### Indicadores

- Novos leads;
- Leads qualificados;
- Aguardando atendimento;
- Aguardando retorno;
- Follow-ups atrasados;
- Conversas não respondidas;
- Leads ganhos;
- Leads perdidos.

### Critérios de aceite

- Filtro de período;
- Dados isolados por organização;
- Cards clicáveis;
- Consultas otimizadas;
- Estado vazio;
- Horário da última atualização.

---

## História US-044 — Criar visão do funil

**Como gestor**, quero entender a distribuição e conversão dos leads.

### Critérios de aceite

- Quantidade por etapa;
- Taxa de conversão;
- Ganhos e perdas;
- Motivos de perda;
- Filtro por serviço;
- Filtro por responsável;
- Filtro por período.

---

## História US-045 — Medir tempo de resposta

**Como gestor**, quero identificar atrasos no atendimento.

### Critérios de aceite

- Tempo até primeira resposta;
- Tempo entre mensagem recebida e resposta humana;
- Conversas fora do limite definido;
- Exclusão opcional das respostas automáticas;
- Dados agregados por responsável.

---

# 15. EP-12 — Arquivos e anexos

## Objetivo

Permitir o recebimento e a visualização segura de mídias.

## História US-046 — Armazenar anexos

**Como sistema**, quero armazenar arquivos recebidos pelo WhatsApp.

### Tipos iniciais

- Imagem;
- PDF;
- Documento;
- Áudio.

### Critérios de aceite

- Download através do provedor;
- Validação de tamanho;
- Validação de MIME type;
- Armazenamento no R2;
- Metadados no PostgreSQL;
- Acesso por URL temporária;
- Separação por organização;
- Falhas registradas.

---

## História US-047 — Exibir anexos no painel

**Como atendente**, quero visualizar ou baixar os anexos enviados pelo contato.

### Critérios de aceite

- Preview de imagem;
- Player de áudio;
- Identificação do documento;
- Download autorizado;
- Arquivo indisponível possuir estado de erro;
- URL expirar.

---

# 16. EP-13 — Segurança, LGPD e auditoria

## Objetivo

Proteger dados pessoais e operações administrativas.

## História US-048 — Implementar auditoria

**Como administrador**, quero rastrear alterações importantes.

### Operações auditadas

- Login;
- Alteração de usuário;
- Alteração de responsável;
- Movimentação de lead;
- Pausa da automação;
- Retomada da automação;
- Marcação como ganho;
- Marcação como perdido;
- Reprocessamento de mensagem;
- Alteração de configurações;
- Exportação de dados.

### Critérios de aceite

- Autor identificado;
- Entidade identificada;
- Valores anteriores e posteriores;
- Data e IP registrados;
- Dados sensíveis mascarados;
- Logs de auditoria imutáveis pela interface.

---

## História US-049 — Registrar opt-out

**Como contato**, quero solicitar que não sejam enviadas novas mensagens.

### Critérios de aceite

- Palavras-chave identificadas;
- Opt-out registrado;
- Follow-ups cancelados;
- Automação interrompida;
- Mensagem de confirmação enviada;
- Atendente poder visualizar o estado;
- Reativação somente mediante ação explícita.

---

## História US-050 — Exportar dados do contato

**Como administrador**, quero localizar e exportar os dados relacionados a uma pessoa.

### Critérios de aceite

- Contato localizado por telefone ou e-mail;
- Dados relacionados consolidados;
- Operação auditada;
- Acesso restrito;
- Exportação em formato estruturado;
- Anexos referenciados.

---

## História US-051 — Aplicar proteções da API

### Critérios de aceite

- HTTPS obrigatório em produção;
- Helmet;
- CORS restritivo;
- Rate limit;
- Limites de payload;
- Validação global;
- Erros internos não expostos;
- Secrets criptografados;
- Tokens e senhas ausentes dos logs.

---

# 17. EP-14 — Observabilidade e resiliência

## Objetivo

Permitir rastrear falhas e operar o sistema de maneira segura.

## História US-052 — Criar logs estruturados

**Como operador**, quero rastrear uma mensagem do webhook até o envio.

### Campos mínimos

```text
timestamp
level
service
environment
requestId
organizationId
userId
contactId
leadId
conversationId
messageId
provider
event
duration
errorCode
```

### Critérios de aceite

- Logs JSON;
- Correlation ID;
- Contexto propagado;
- Dados sensíveis mascarados;
- Erros com stack em ambiente interno;
- Eventos padronizados.

---

## História US-053 — Implementar health e readiness

**Como infraestrutura**, quero verificar o estado dos processos.

### Endpoints

```text
GET /health
GET /ready
```

### Critérios de aceite

- `health` verificar o processo;
- `ready` validar banco;
- `ready` validar configurações;
- Dependências degradáveis não derrubarem todo o sistema;
- Resposta padronizada;
- Tempo máximo de verificação.

---

## História US-054 — Implementar retry com backoff

**Como sistema**, quero recuperar falhas temporárias sem duplicar operações.

### Critérios de aceite

- Classificação de erro recuperável;
- Backoff progressivo;
- Número máximo de tentativas;
- Registro da última falha;
- Idempotência;
- Dead letter após limite;
- Retry manual auditado.

---

## História US-055 — Criar métricas operacionais

### Métricas

- Webhooks recebidos;
- Webhooks duplicados;
- Mensagens enviadas;
- Falhas;
- Retries;
- Dead letters;
- Tempo de processamento;
- Jobs atrasados;
- Conversas aguardando humano.

---

# 18. EP-15 — Infraestrutura e deploy

## Objetivo

Disponibilizar o sistema de maneira reproduzível e recuperável.

## História US-056 — Criar containers

**Como infraestrutura**, quero executar todos os componentes com Docker.

### Serviços

- Web;
- API;
- Worker;
- PostgreSQL;
- Proxy reverso.

### Critérios de aceite

- Imagens separadas;
- Build multi-stage;
- Usuário não root;
- Health checks;
- Variáveis externas;
- Volumes persistentes;
- Logs enviados para stdout.

---

## História US-057 — Criar ambiente de homologação

**Como equipe**, quero validar alterações antes da produção.

### Critérios de aceite

- Domínio separado;
- Banco separado;
- Instância de WhatsApp separada;
- Secrets separados;
- Bucket separado;
- Deploy independente;
- Dados de produção não utilizados.

---

## História US-058 — Criar pipeline CI/CD

### Etapas

```text
Install
Lint
Type check
Unit tests
Integration tests
Build
Docker build
Migration check
Deploy
Health validation
```

### Critérios de aceite

- Pipeline bloquear código inválido;
- Migration executada de maneira controlada;
- Falha de health check interromper o deploy;
- Artefatos identificados por versão;
- Possibilidade de rollback.

---

## História US-059 — Configurar backups

**Como operador**, quero recuperar os dados caso exista falha no servidor.

### Critérios de aceite

- Backup diário;
- Cópia fora da VPS;
- Retenção definida;
- Banco criptografado;
- Procedimento de restauração documentado;
- Restauração testada;
- Arquivos do R2 com política de retenção.

---

# 19. EP-16 — Homologação do cliente piloto

## Objetivo

Validar o sistema em um escritório real.

## História US-060 — Configurar organização piloto

### Critérios de aceite

- Organização criada;
- Usuários cadastrados;
- Instância conectada;
- Serviço configurado;
- Funil configurado;
- Templates revisados;
- Follow-ups configurados;
- Horário de atendimento configurado.

---

## História US-061 — Executar roteiro de homologação

### Cenários

1. Novo contato inicia conversa;
2. Sistema apresenta os serviços;
3. Contato seleciona abertura de empresa;
4. Sistema coleta os dados;
5. Lead é criado;
6. Lead aparece no painel;
7. Automação transfere para humano;
8. Atendente assume;
9. Atendente envia mensagem;
10. Lead muda de etapa;
11. Follow-up é agendado;
12. Contato responde;
13. Follow-up é cancelado;
14. Lead é marcado como ganho;
15. Indicadores são atualizados.

### Critérios de aceite

- Todos os cenários registrados;
- Falhas classificadas;
- Erros críticos corrigidos;
- Escritório confirmar que o fluxo é utilizável;
- Logs permitirem rastrear cada cenário.

---

# 20. Ordem recomendada de implementação

## Sprint 0 — Fundação

- EP-01 Fundação;
- Estrutura do monorepo;
- Configurações;
- Qualidade;
- Docker local;
- Banco inicial.

### Resultado esperado

```text
Web, API e worker executando localmente.
```

---

## Sprint 1 — Persistência e autenticação

- EP-02 Banco;
- EP-03 Autenticação;
- Organizações;
- Usuários;
- Permissões;
- Isolamento multi-tenant.

### Resultado esperado

```text
Usuário autenticado acessando uma organização isolada.
```

---

## Sprint 2 — Entrada de mensagens

- Contrato do WhatsAppProvider;
- Adapter Uazapi;
- Webhook;
- Idempotência;
- Contatos;
- Conversas;
- Mensagens recebidas.

### Resultado esperado

```text
Mensagem real do WhatsApp chegando e sendo armazenada.
```

---

## Sprint 3 — Saída de mensagens

- Envio manual;
- Transactional outbox;
- Worker;
- Retry;
- Status de mensagem;
- Dead letter inicial.

### Resultado esperado

```text
Mensagem registrada no sistema e enviada para o WhatsApp.
```

---

## Sprint 4 — Qualificação automática

- Serviços;
- Máquina de estados;
- Templates;
- Fluxo de abertura de empresa;
- Validações;
- Transferência humana.

### Resultado esperado

```text
Lead percorrendo todo o fluxo de qualificação pelo WhatsApp.
```

---

## Sprint 5 — Painel operacional

- Layout;
- Lista de conversas;
- Histórico;
- Envio pelo painel;
- Dados do lead;
- Assumir conversa;
- Pausar automação.

### Resultado esperado

```text
Atendente operando as conversas pela plataforma.
```

---

## Sprint 6 — CRM e funil

- Lista de leads;
- Detalhe;
- Responsáveis;
- Etapas;
- Kanban;
- Ganho e perda;
- Notas internas.

### Resultado esperado

```text
Processo comercial organizado em um funil.
```

---

## Sprint 7 — Follow-ups

- Sequências;
- Agendamento;
- Worker;
- Cancelamento;
- Opt-out;
- Retry;
- Dead letter.

### Resultado esperado

```text
Leads sem resposta recebendo acompanhamento controlado.
```

---

## Sprint 8 — Indicadores e estabilização

- Dashboard;
- Métricas;
- Auditoria;
- LGPD;
- Segurança;
- Backups;
- Testes ponta a ponta;
- Homologação.

### Resultado esperado

```text
MVP disponível para operação com o primeiro cliente.
```

---

# 21. Dependências entre épicos

```text
EP-01 Fundação
    ↓
EP-02 Banco
    ↓
EP-03 Autenticação
    ↓
EP-04 WhatsApp
    ↓
EP-05 Conversas
    ↓
EP-06 Qualificação
    ↓
EP-07 Leads e Funil
    ↓
EP-08 Atendimento Humano
    ↓
EP-09 Follow-ups
    ↓
EP-10 Painel
    ↓
EP-11 Dashboard
    ↓
EP-16 Homologação
```

Os épicos de segurança, observabilidade e infraestrutura deverão evoluir paralelamente, e não apenas ao final.

---

# 22. Definition of Ready

Uma história estará pronta para desenvolvimento quando:

- Objetivo estiver claro;
- Critérios de aceite estiverem definidos;
- Dependências estiverem identificadas;
- Contratos de entrada e saída estiverem definidos;
- Regras de negócio estiverem documentadas;
- Protótipo estiver disponível quando necessário;
- Não existirem decisões arquiteturais críticas pendentes.

---

# 23. Definition of Done

Uma história será considerada concluída quando:

- Código implementado;
- Type check aprovado;
- Lint aprovado;
- Testes unitários aprovados;
- Testes de integração aprovados quando aplicáveis;
- Critérios de aceite validados;
- Logs adicionados;
- Erros tratados;
- Segurança revisada;
- Documentação atualizada;
- Migration revisada;
- Funcionalidade validada no ambiente de homologação;
- Nenhum dado de outra organização estiver acessível.

---

# 24. Estratégia de branches e commits

## Branches

```text
main
develop
feature/US-XXX-descricao
fix/US-XXX-descricao
hotfix/descricao
```

Caso o projeto seja desenvolvido por uma equipe pequena, a branch `develop` poderá ser removida e o fluxo poderá utilizar branches curtas diretamente sobre `main`, com ambiente de homologação por pull request.

## Commits

```text
feat(leads): create lead automatically
fix(webhook): prevent duplicated inbound messages
refactor(messages): extract message factory
test(follow-up): cover cancellation rules
docs(api): document webhook contract
chore(ci): add integration test job
```

---

# 25. Estrutura padrão de um ticket

## Identificação

```text
US-XXX — Nome da história
```

## Contexto

Descrição do problema ou da necessidade.

## Objetivo

Resultado esperado.

## Regras de negócio

Regras que deverão ser respeitadas.

## Critérios de aceite

Condições observáveis que determinam a conclusão.

## Tarefas técnicas

Etapas previstas para implementação.

## Testes obrigatórios

Cenários mínimos.

## Logs e métricas

Eventos que deverão ser registrados.

## Dependências

Outros tickets, módulos ou integrações.

## Fora do escopo

Comportamentos que não deverão ser desenvolvidos nesse ticket.

---

# 26. Primeiro fluxo vertical recomendado

Antes de desenvolver toda a interface, o primeiro marco técnico deverá ser:

```text
POST público /api/webhooks/whatsapp/uazapi/:instanceId/:secret
             ↓ Nginx remove o prefixo /api
POST interno /webhooks/whatsapp/uazapi/:instanceId/:secret
             ↓
Verificar segredo
             ↓
Normalizar evento
             ↓
Verificar idempotência
             ↓
Criar ou atualizar contato
             ↓
Criar ou recuperar conversa
             ↓
Persistir mensagem recebida
             ↓
Executar estado inicial
             ↓
Criar mensagem de resposta
             ↓
Criar item na outbox
             ↓
Worker enviar para Uazapi
             ↓
Atualizar status da mensagem
```

Esse fluxo valida antecipadamente:

- Integração;
- Modelagem;
- Transações;
- Idempotência;
- Arquitetura modular;
- Worker;
- Outbox;
- Logs;
- Comunicação real.

---

# 27. Primeiras tarefas para criação no board

## Fundação

```text
US-001 Criar monorepo
US-002 Configurar padrões de código
US-003 Configurar variáveis de ambiente
US-004 Configurar PostgreSQL e Prisma
US-005 Criar modelo inicial de dados
US-006 Criar abstrações de repositório
```

## Segurança e acesso

```text
US-007 Implementar autenticação
US-008 Implementar autorização
US-009 Gerenciar usuários
```

## WhatsApp

```text
US-010 Criar contrato WhatsAppProvider
US-011 Implementar adapter Uazapi
US-012 Receber webhooks
US-013 Garantir idempotência
```

## Conversas

```text
US-014 Criar ou atualizar contato
US-015 Criar ou recuperar conversa
US-016 Persistir mensagem recebida
US-017 Enviar mensagem manual
US-018 Implementar transactional outbox
```

---

# 28. Critério de encerramento do MVP

O MVP estará pronto para operação quando for possível:

1. Conectar um número de WhatsApp;
2. Receber uma mensagem;
3. Criar o contato;
4. Criar o lead;
5. Coletar os dados de qualificação;
6. Exibir a conversa no painel;
7. Transferir para atendimento humano;
8. Responder pelo painel;
9. Movimentar o lead no funil;
10. Agendar acompanhamento;
11. Cancelar acompanhamento após resposta;
12. Marcar o lead como ganho ou perdido;
13. Consultar os principais indicadores;
14. Rastrear erros e mensagens;
15. Restaurar os dados através de backup;
16. Garantir isolamento entre organizações.

---

# 29. Diretriz final de desenvolvimento

A principal prioridade não será criar muitas telas ou disponibilizar grande quantidade de configurações.

A prioridade será criar um fluxo confiável de ponta a ponta:

```text
Mensagem recebida
    ↓
Informação organizada
    ↓
Lead qualificado
    ↓
Atendimento humano
    ↓
Acompanhamento
    ↓
Conversão
```

Toda decisão técnica deverá ser avaliada com base em quatro perguntas:

1. Essa funcionalidade é necessária para validar o MVP?
2. A solução mantém o domínio desacoplado dos provedores?
3. O processamento é idempotente e rastreável?
4. A solução poderá evoluir sem exigir reescrita completa?

Caso a resposta seja negativa, a implementação deverá ser simplificada ou postergada.
