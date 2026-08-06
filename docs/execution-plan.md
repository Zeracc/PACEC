# Plano de Execução Autônoma — PACEC MVP

## Objetivo

Este documento registra o estado executável do MVP e é a fonte de continuidade
do desenvolvimento. Em uma nova conversa, a instrução suficiente é:
**“continue conforme `docs/execution-plan.md`”**.

## Regras de execução

O desenvolvimento deve avançar sem confirmação entre tarefas locais e
reversíveis. A cada mudança:

1. preservar alterações do usuário que não pertençam ao escopo;
2. atualizar migrações e documentação quando necessário;
3. escrever testes proporcionais ao risco;
4. executar lint, typecheck, build, formatação e testes relevantes;
5. não criar commits nem publicar artefatos sem solicitação;
6. solicitar aprovação antes de qualquer alteração externa crítica.

Exigem aprovação explícita:

- credenciais reais de Uazapi, R2, banco, domínio ou outro serviço;
- deploy, DNS, webhook externo ou envio real de WhatsApp;
- migração, reset ou exclusão em homologação/produção;
- criação de recurso pago;
- decisão nova sobre preço, LGPD, retenção ou política comercial.

## Estado do MVP em 2026-07-28

| Escopo                                  | Histórias  | Estado                                          |
| --------------------------------------- | ---------- | ----------------------------------------------- |
| Fundação, qualidade e configuração      | US-001–003 | Concluído                                       |
| PostgreSQL, Prisma e repositórios       | US-004–006 | Concluído                                       |
| Autenticação, permissões e usuários     | US-007–009 | Concluído                                       |
| Provider WhatsApp, Uazapi e webhooks    | US-010–013 | Concluído                                       |
| Contatos, conversas, mensagens e outbox | US-014–019 | Concluído                                       |
| Serviços e qualificação automatizada    | US-020–025 | Concluído                                       |
| Leads, funil e atendimento humano       | US-026–032 | Concluído                                       |
| Follow-ups automáticos                  | US-033–038 | Concluído                                       |
| Painel operacional                      | US-039–042 | Concluído                                       |
| Dashboard e indicadores                 | US-043–045 | Concluído                                       |
| Arquivos e anexos                       | US-046–047 | Concluído; ativação R2 depende de credenciais   |
| Segurança, LGPD e auditoria             | US-048–051 | Concluído                                       |
| Observabilidade e resiliência           | US-052–055 | Concluído                                       |
| Containers, CI e homologação            | US-056–059 | Concluído tecnicamente; deploy externo pendente |
| Configuração do piloto                  | US-060     | Preparado; execução bloqueada por aprovação     |
| Homologação do piloto                   | US-061     | Roteiro pronto; confirmação real pendente       |

## Extensão validada em 2026-08-06

A auditoria do fluxo ampliado está em `docs/MVP_VALIDATION.md`. Sem recriar os
módulos existentes, foram adicionados processo operacional pós-venda, snapshot
do checklist, solicitação documental sequencial, associação determinística de
mídia, OCR local/mock assíncrono com revisão humana e telas/indicadores de
processos. Homologação com providers reais continua dependente de aprovação e
credenciais.

## Entregas implementadas

### Fluxo comercial

- Webhook durável, normalizado e idempotente;
- criação ou atualização de contato, conversa e mensagem;
- status de envio sem regressão indevida;
- envio manual transacional via outbox e worker;
- máquina de qualificação com validação, correção, opt-out e transferência;
- criação de lead, histórico, responsável, etapa, ganho e perda;
- atendimento humano, pausa e retomada da automação, notas e revisões;
- sequências, agendamento, cancelamento, retry e dead letter de follow-up.

### Operação web

- login com access/refresh cookies e renovação de sessão;
- dashboard, funil e tempo de resposta;
- lista e detalhe de conversas;
- lista, detalhe e Kanban de leads;
- follow-ups, contatos, equipe, notificações e configurações;
- estados de carregamento, erro, vazio e reversão de atualização otimista.

### Dados, segurança e observabilidade

- modelo multi-tenant com UUIDs, constraints e índices;
- repositórios compartilhados entre API e worker;
- exportação LGPD, opt-out, auditoria e tentativas negadas;
- Helmet, CORS, rate limit, limites de payload e erros sanitizados;
- logs estruturados com request ID e contexto do usuário/organização;
- health, readiness, métricas estruturadas, retries e dead letters;
- anexos com MIME permitido, hash, chave segregada por organização e URL
  assinada de curta duração;
- criptografia AES-256-GCM para secrets persistidos.

### Entrega e infraestrutura

- imagens separadas para API, web e worker, executadas sem root;
- proxy Nginx e Compose local completo;
- workflow de CI para qualidade, integração e imagens;
- deploy de homologação manual e protegido;
- scripts de backup criptografado e restauração restrita a banco de teste;
- provisionamento idempotente do piloto, bloqueado por variável de segurança;
- roteiro de homologação com 15 cenários e critérios de aceite.

## Validação registrada

Executado em 2026-07-28:

- oito migrações aplicadas no banco local e no banco de testes;
- seed local concluído;
- testes de banco: 2 aprovados;
- testes de autenticação: 3 aprovados;
- testes de WhatsApp: 10 aprovados;
- teste de qualificação comercial: 1 aprovado;
- teste de worker/follow-up: 1 aprovado;
- `bun run check`: aprovado;
- `bun run format:check`: aprovado;
- teste HTTP real: página de login `200`, acesso anônimo a `/auth/me` `401`,
  login `201`, dois cookies emitidos e `/auth/me` autenticado `200`;
- contrato Swagger do login validado com `email` e `password` obrigatórios.
- configuração do Compose local e de homologação: válida;
- etapa de build da imagem da API: compilada até o runner; a exportação local
  foi interrompida por erro de I/O no disco do Docker Desktop, montado como
  somente leitura;
- frontend compilado também com `NEXT_PUBLIC_API_URL=/api`.

## Pendência do ambiente local

O Docker Desktop local precisa ter o VHD de dados reparado ou recuperado antes
de voltar a iniciar os bancos e exportar imagens. A aplicação não executa
reset automático porque isso poderia apagar volumes. Consulte
`deploy/README.md` para o procedimento conservador.

## Próximas ações permitidas sem aprovação

1. corrigir regressões encontradas por CI ou testes locais;
2. ampliar cobertura automatizada;
3. revisar documentação e observabilidade;
4. validar novamente imagens e configuração de containers.

## Próximas ações que aguardam aprovação

1. fornecer secrets e criar o ambiente real de homologação;
2. publicar imagens e executar o deploy;
3. configurar R2 e retenção no provedor;
4. conectar a instância Uazapi e registrar o webhook;
5. executar `bun run pilot:configure` com os dados reais;
6. enviar mensagens reais e coletar as evidências dos 15 cenários;
7. obter a confirmação escrita do escritório piloto.

O MVP somente deve ser declarado homologado após todos os itens de
`docs/pilot-homologation.md` possuírem evidência, não existirem falhas
bloqueantes/altas e o escritório confirmar que o fluxo é utilizável.
