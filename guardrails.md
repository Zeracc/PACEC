# Guardrails do PACEC

> **Leitura obrigatória antes de qualquer desenvolvimento, correção,
> investigação ou implantação**, por pessoas ou agentes (Claude, Codex e
> outros). Este documento prevalece sobre sugestões do agente e sobre textos
> antigos da documentação. Quando algo aqui entrar em conflito com um pedido,
> pare e pergunte ao responsável antes de agir.

Consolida as regras de `CONTRIBUTING.md`, `README.md`,
`docs/deployment-separation.md`, `docs/architecture/juridico.md`,
`docs/entregas/*`, `docs/juridico-runtime.md`, `docs/meta-cloud.md`,
`docs/uazapi.md`, `docs/operations-runbook.md`, `docs/production.md`,
`docs/pilot-homologation.md`, `docs/mvp-whatsapp-automation.md`,
`docs/POS_FECHAMENTO.md`, `docs/cloudflare-r2-document-retention.md`,
`docs/context.md`, hooks (`.husky`), CI (`.github/workflows`) e as regras
definidas pelo responsável do projeto durante os incidentes de setembro de
2026 (seção 11).

---

## 1. Como usar este documento

1. Leia este arquivo inteiro antes de começar. Depois leia os documentos
   específicos da área que será alterada (tabela da seção 2.4).
2. Identifique **qual produto** será afetado: Contábil, Jurídico ou pacote
   compartilhado. Uma alteração em pacote compartilhado afeta os dois.
3. Se a tarefa exigir contrariar uma **decisão fixa** (seção 3), não execute.
   Explique o conflito e peça autorização explícita.
4. Se a documentação estiver contraditória, siga a ordem de prioridade abaixo e
   registre a contradição na seção 12.

Ordem de prioridade das fontes:

1. `guardrails.md` (este arquivo);
2. `docs/deployment-separation.md` (decisão arquitetural aceita);
3. `docs/operations-runbook.md` (única sequência executável de operação);
4. documentos de entrega (`docs/entregas/*`) e de integração;
5. README, CONTRIBUTING e demais guias;
6. `docs/context.md` e `docs/institutional-site-brief.md` (históricos, não
   operacionais).

---

## 2. Mapa do sistema

### 2.1 Produtos

| Produto        | Apps                                                             | Portas locais                         | Banco                                                                                                         | Arquivo de ambiente                                                             |
| -------------- | ---------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| PACEC Contábil | `apps/api`, `apps/web`, `apps/worker`                            | API 3001, web 3000                    | container `pacec-postgres`, `localhost:5432`, db `pacec`                                                      | `.env`                                                                          |
| Testes         | —                                                                | —                                     | container `pacec-postgres-test`, `localhost:5433`: `pacec_test` (Contábil) e `pacec_juridico_test` (Jurídico) | `TEST_DATABASE_URL` no `.env`; Jurídico: `JURIDICO_TEST_DATABASE_URL` ou padrão |
| Piloto Uazapi  | stack Docker `pacec-pilot`                                       | 8080 (app), 8081 (webhook), 5442 (db) | banco do projeto Compose `pacec-pilot`                                                                        | `.env` + `docker-compose.pilot.yml`                                             |
| PACEC Jurídico | `apps/juridico-api`, `apps/juridico-web`, `apps/juridico-worker` | API 3101 (loopback), web 3102         | container `pacec-juridico-db`, `127.0.0.1:5544`, db `pacec_juridico`                                          | **somente** `.env.juridico`                                                     |

O container `pacec-juridico-db` (volume `pacec_juridico_data`) foi criado fora
do `docker-compose.yml` e **não sobe com `bun run db:up`**. Inicie com
`docker start pacec-juridico-db`.

Única infraestrutura compartilhada e documentada: o container de OCR
(PaddleOCR, porta 8088), que não armazena dados, e **só no desenvolvimento
local**. A pilha em container do Jurídico tem o serviço `juridico-ocr`
próprio, sem porta publicada, porque no destino o Contábil não existe
(entrega 023). Qualquer outro compartilhamento é proibido (seção 3.1).

### 2.2 Pacotes (`packages/*`)

| Pacote                                            | Responsabilidade                                                  | Usado por |
| ------------------------------------------------- | ----------------------------------------------------------------- | --------- |
| `@pacec/config`                                   | validação de ambiente, `*_FILE`, criptografia de segredos         | ambos     |
| `@pacec/contracts`                                | contratos e políticas (WhatsApp safety, providers)                | ambos     |
| `@pacec/database`                                 | Prisma schema, migrations, repositórios                           | Contábil  |
| `@pacec/juridico-database`                        | schema, migrations e repositórios só do Jurídico (entrega 016)    | Jurídico  |
| `@pacec/logger`                                   | logs estruturados com mascaramento                                | ambos     |
| `@pacec/auth`                                     | autenticação/permissões NestJS do Contábil                        | Contábil  |
| `@pacec/juridico-auth`                            | cópia do `auth` sobre o banco do Jurídico (entrega 017)           | Jurídico  |
| `@pacec/crm`                                      | módulos CRM (leads, conversas, dashboard...) usados pelo Jurídico | Jurídico  |
| `@pacec/whatsapp`                                 | adaptadores Uazapi e Meta Cloud                                   | ambos     |
| `@pacec/scheduling`                               | agenda                                                            | ambos     |
| `@pacec/judicial`                                 | contratos, parser de comandos, comparação de snapshots            | Jurídico  |
| `@pacec/judicial-store`                           | schema `judicial`, fila de consultas, inbox/outbox WhatsApp       | Jurídico  |
| `@pacec/judicial-whatsapp`                        | resolução da conexão por escritório, webhook e envio jurídico     | Jurídico  |
| `@pacec/tjmg-collector`                           | coleta PJe (Playwright)                                           | Jurídico  |
| `@pacec/eproc-collector`                          | coleta eproc com captcha via PaddleOCR                            | Jurídico  |
| `@pacec/djen-collector`                           | consulta de intimações do DJEN por OAB (API pública do CNJ)       | Jurídico  |
| `@pacec/ui`, `eslint-config`, `typescript-config` | UI e configuração                                                 | ambos     |

### 2.3 Webhooks

| Produto  | Provedor | Rota interna (API direta)                          | Rota pública via Nginx                           |
| -------- | -------- | -------------------------------------------------- | ------------------------------------------------ |
| Contábil | Uazapi   | `POST /webhooks/whatsapp/uazapi/:instance/:secret` | `/api/webhooks/whatsapp/uazapi/...`              |
| Contábil | Meta     | `GET/POST /webhooks/whatsapp/meta`                 | `/api/webhooks/whatsapp/meta`                    |
| Jurídico | Uazapi   | `POST /webhooks/juridico/uazapi/:instance/:secret` | `/api/webhooks/juridico/uazapi/...` (porta 8091) |
| Jurídico | Meta     | `GET/POST /webhooks/juridico/meta`                 | `/api/webhooks/juridico/meta` (porta 8091)       |

Um aplicativo Meta possui **uma única URL de callback**. Um número/aplicativo
atende **um único produto**. Antes de investigar código de "mensagem não
chega", confira onde o callback está apontado (seção 5.2).

### 2.4 Documentos por área

| Área alterada                           | Leia antes                                                                                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Qualquer investigação de sintoma        | `docs/problemas-recorrentes.md`                                                                                                              |
| Separação Contábil/Jurídico             | `docs/deployment-separation.md`, `docs/entregas/001-*`                                                                                       |
| Jurídico: runtime, banco, consultas     | `docs/juridico-runtime.md`, `docs/architecture/juridico.md`                                                                                  |
| Jurídico: WhatsApp                      | `docs/entregas/002-juridico-whatsapp.md`, `docs/entregas/003-*`, `docs/meta-cloud.md`                                                        |
| Jurídico: catálogo e agendamento        | `docs/entregas/004-juridico-catalogo-servicos.md`, `docs/juridico-runtime.md`                                                                |
| Jurídico: intimações do DJEN por OAB    | `docs/entregas/005-juridico-intimacoes-djen.md`, `packages/djen-collector/README.md`                                                         |
| Jurídico: intimação x processo/aviso    | `docs/entregas/006-juridico-intimacao-processo.md`, `docs/entregas/005-*`                                                                    |
| Jurídico: reprocessar consulta/envio    | `docs/entregas/007-juridico-reprocessamento-painel.md`, `docs/juridico-runtime.md`                                                           |
| Jurídico: advogados e OABs (Equipe)     | `docs/entregas/008-juridico-equipe-advogados.md`, `docs/entregas/005-*`                                                                      |
| Jurídico: follow-ups/Acompanhamentos    | `docs/entregas/009-juridico-remover-acompanhamentos.md`                                                                                      |
| Jurídico: cliente sem WhatsApp          | `docs/entregas/010-juridico-cliente-sem-whatsapp.md`, `docs/entregas/002-*`                                                                  |
| Jurídico: clique no lead / ícones       | `docs/entregas/011-juridico-intimacao-leads-icones.md`                                                                                       |
| Jurídico: indicador de alertas          | `docs/entregas/012-juridico-indicador-alertas.md`                                                                                            |
| Jurídico: implantação, backup, retenção | `docs/entregas/014-juridico-implantacao-container.md`                                                                                        |
| Jurídico: separação e repositório único | `docs/entregas/015-juridico-separacao-trava.md`, `docs/entregas/022-juridico-repositorio-proprio.md`, `scripts/juridico-repo/manifesto.json` |
| Ensaio para gravação de conteúdo        | `docs/entregas/013-juridico-ensaio-conteudo.md`, `docs/entregas/006-*`                                                                       |
| WhatsApp Contábil (Uazapi/Meta)         | `docs/uazapi.md`, `docs/meta-cloud.md`, `docs/mvp-whatsapp-automation.md`                                                                    |
| Proposta, pagamento, OCR, documentos    | `docs/POS_FECHAMENTO.md`, `docs/cloudflare-r2-document-retention.md`                                                                         |
| Docker, túnel, backup, deploy           | `docs/operations-runbook.md`, `docs/production.md`                                                                                           |
| Jurídico: implantação em container      | `docs/operations-runbook.md` (seção "PACEC Jurídico: pilha própria")                                                                         |
| Jurídico: OCR, captcha do eproc         | `docs/entregas/023-juridico-ocr-na-pilha.md`, `docs/operations-runbook.md` (seção "OCR")                                                     |
| Homologação do Jurídico                 | `docs/juridico-homologation.md`                                                                                                              |
| Homologação do Contábil (piloto)        | `docs/pilot-homologation.md`                                                                                                                 |
| Estilos do painel                       | `apps/*/app/styles/README.md`                                                                                                                |
| O que já foi entregue e enviado         | `docs/entregas/README.md`                                                                                                                    |

---

## 3. Decisões fixas (não alterar sem autorização explícita e por escrito)

### 3.1 Separação de ambientes Contábil x Jurídico

- Cada produto tem **banco, domínio, instância WhatsApp e segredos próprios**.
  Não há seleção de produto por organização nem troca de produto pelo painel.
- O Jurídico **nunca** aponta para o banco do Contábil, nem o contrário. O
  runtime jurídico recusa iniciar quando `JURIDICO_DATABASE_URL` aponta para o
  mesmo servidor/porta/banco do `DATABASE_URL` do `.env` contábil.
- O runtime jurídico carrega **somente** `.env.juridico`. Não reintroduza
  `--env-file=.env` nos scripts jurídicos.
- `ENCRYPTION_KEY`, `JURIDICO_JWT_SECRET` e o token de verificação de webhook
  são próprios de cada produto. Não copie esses segredos de um arquivo para o
  outro. O `META_APP_SECRET` pertence ao aplicativo Meta do produto; um
  aplicativo Meta atende um único produto.
- Não copie credenciais, contatos, leads ou conversas entre bancos. Dados de um
  produto não podem aparecer no painel do outro.
- "Reaproveitar configuração" nunca justifica juntar bancos. Se uma
  configuração precisa existir nos dois produtos, ela é cadastrada em cada um.

### 3.2 Configuração por escritório

- Credenciais de WhatsApp por escritório (Phone Number ID, WABA ID, token,
  versão da Graph API, template, URL/segredo Uazapi) ficam no banco, em
  `WhatsAppInstance`, cadastradas em **Configurações → Conectar WhatsApp** do
  próprio produto, com token criptografado.
- **Proibido** colocar credenciais de escritório em variável de ambiente. Env
  contém somente segredos da aplicação/implantação (`ENCRYPTION_KEY`,
  `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, JWT, URL do banco).
- Não existe token Meta global usado como fallback entre clientes.
- O catálogo de serviços do Jurídico (tela **Catálogo**, rotas
  `/judicial-services`) pertence ao dono do sistema, não ao escritório. O
  acesso vem de `JURIDICO_SYSTEM_ADMIN_USER_IDS` no `.env.juridico` (ids de
  usuário, não credenciais de escritório): `OWNER` e `ADMIN` têm as mesmas
  permissões e a tela Equipe troca papéis, então um papel seria auto-concedível
  pelo painel. Não crie tabela nem tela paralela à `Service` para isso.
- A tela **Escritórios** (rotas `/judicial-offices`) usa a mesma lista e é a
  **única** que cruza a fronteira entre escritórios. Ela administra a
  contratação: lista nome, datas e contagem de usuários, e encerra ou reativa
  um contrato. Nunca pode devolver processo, lead, conversa, contato ou
  mensagem de outro escritório — o isolamento de 3.1 continua valendo para todo
  o resto. Encerrar inicia a contagem da retenção, por isso exige confirmação
  pelo nome e fica na auditoria (`OFFICE_CANCELED`). Exceção aprovada pelo
  responsável em 21/09/2026 **sob a condição de não haver vazamento de acesso
  entre escritórios**: `judicial-offices.test.ts` fixa os campos devolvidos
  pelas três rotas e falha se um dado de cliente de outro escritório aparecer.
  Acrescentar campo a essas respostas exige nova autorização.

### 3.3 Arquitetura de código

- Apps não importam arquivos internos de outras apps. Compartilhamento somente
  por pacotes `@pacec/*`.
- A fila contábil (outbox, motor de atendimento) não participa do fluxo
  jurídico, e o worker jurídico não consome a outbox contábil.
- Domínio desacoplado de fornecedor: casos de uso dependem do contrato
  `WhatsAppProvider`, nunca de tipos/URLs da Uazapi ou da Meta.
- Não introduzir microsserviço, Redis ou nova infraestrutura sem decisão
  registrada.
- `NODE_ENV=production` continua bloqueado no Jurídico até a homologação.
- O Jurídico será um repositório próprio (decisão do responsável,
  22/09/2026). Ele só pode alcançar o que está em
  `scripts/juridico-repo/manifesto.json`; o que ainda liga os dois produtos
  está listado ali como pendência, com a etapa que a resolve.
  `separacao.test.ts` falha se o Jurídico passar a depender de algo novo do
  Contábil. Não acrescente pendência para fazer o teste passar.

### 3.4 Regras de negócio jurídicas

- CPF e número CNJ são identificadores de pesquisa, **nunca** prova de
  identidade. O funcionário valida o contato e aprova o vínculo por processo.
- A API não aceita concessão de acesso fornecida pelo cliente.
- Revalidar concessão na solicitação, na execução e imediatamente antes do envio.
- Falha de consulta não significa ausência de novidades. Consulta inicial cria
  referência, não notifica o passado como novidade.
- Nunca manter transação/bloqueio durante navegação no tribunal.
- Opt-out (`SAIR`, `PARAR`, `CANCELAR MENSAGENS`) cancela pendências e não é
  reativado automaticamente.
- Envio incerto (`UNKNOWN`) não é reenviado automaticamente. O reenvio pelo
  painel é manual, exige confirmação explícita de quem clica e fica na
  auditoria (`WHATSAPP_REQUEUED`).

### 3.5 Regras de mensagens WhatsApp

- Janela de 24 horas, consentimento, opt-out e circuit breaker são obrigatórios
  antes de qualquer envio. Fora da janela, somente template aprovado.
- Webhook valida segredo/assinatura sobre o corpo bruto antes de persistir.
- Recebimentos são idempotentes (chave única por organização/instância/mensagem).

### 3.6 Proibido criar fluxos paralelos

- Não criar uma segunda forma de fazer o que já existe (ex.: um cadastro de
  "app Meta" dentro da aplicação, uma tabela de configuração paralela à
  `WhatsAppInstance`, um segundo webhook para o mesmo evento).
- Antes de criar tela, tabela, rota ou variável, procure se já existe
  equivalente (`Grep` por nome, rota e modelo Prisma).
- Não remover e recriar funcionalidades entre commits para "testar".

---

## 4. Antes de alterar qualquer coisa

Checklist obrigatório (registre as respostas na descrição do trabalho):

1. **Produto afetado**: Contábil, Jurídico ou pacote compartilhado?
2. **Documentos lidos**: quais da tabela 2.4?
3. **Histórico**: `git log --oneline -- <arquivos>` e leitura dos commits que
   criaram/alteraram o trecho. Entenda por que está assim antes de mudar.
4. **Reprodução**: o problema foi reproduzido? Com quais dados/comandos?
5. **Causa raiz com evidência**: consulta ao banco, log, resposta HTTP,
   configuração externa. Hipótese sem evidência não autoriza alteração.
6. **Configuração x código**: descarte primeiro configuração (URL de callback,
   túnel desligado, porta, arquivo de ambiente, container parado, migration não
   aplicada) antes de alterar código.
7. **Impacto no outro produto**: a mudança altera algo do outro produto? Se sim,
   precisa de autorização.
8. **Decisões fixas**: a mudança contraria a seção 3? Se sim, pare.

---

## 5. Regras de investigação

### 5.1 Geral

- **Leia `docs/problemas-recorrentes.md` antes de investigar.** A maior parte
  dos sintomas já aconteceu, tem causa conhecida e não é bug de código. Quando
  um problema se repetir, registre-o lá.
- Olhe o estado real: `docker ps -a`, portas em uso, processos em execução,
  conteúdo das tabelas, migrations aplicadas (`_prisma_migrations`).
- API (3101), painel (3102) e worker jurídico não rodam em Docker: são
  processos do sistema. Porta ocupada quase sempre é um `dev:juridico` anterior
  ainda vivo, não container.
- **Não deixe processos rodando ao terminar.** Quem sobe `dev:juridico` para
  validar encerra ao final e avisa o responsável; caso contrário a porta fica
  ocupada e o responsável não consegue subir o próprio ambiente.
- Confirme **qual banco** cada processo está usando antes de concluir que
  "dados sumiram" ou "não gravou".
- Nunca imprima segredos em logs, terminal ou mensagens. Mostre apenas presença
  e tamanho.

### 5.2 "Mensagem/lead não chega"

Verifique nesta ordem:

1. O túnel (ngrok/cloudflared) está ativo e aponta para a **porta do produto
   correto** (Contábil 3001/8080/8081; Jurídico 3101)?
2. A URL de callback no provedor aponta para a **rota do produto correto**
   (tabela 2.3)? Para Meta, consulte o campo `webhook_configuration` do Phone
   Number ID pela Graph API (somente leitura).
3. A conexão existe e está ativa em `WhatsAppInstance` **no banco do produto**?
4. Houve recebimento? (`judicial.inbound` no Jurídico; `ProcessedWebhookEvent`
   e `Message` no Contábil.)
5. Os logs do webhook mostram rejeição (assinatura, instância desconhecida,
   erro de gravação)?

---

## 6. Regras de modificação

- Escopo mínimo: altere apenas o necessário para a tarefa. Sem refatorações
  oportunistas, renomeações ou mudanças de estilo não pedidas.
- Siga `CONTRIBUTING.md`: TypeScript estrito, sem `any` sem justificativa,
  `camelCase`/`PascalCase`/`kebab-case`, imports ordenados, imports nomeados.
- Mantenha o padrão do código ao redor (densidade de comentários, nomes, idioma).
- **Nunca engolir erros.** Todo `catch` que converte erro em resposta genérica
  deve registrar log com o código/mensagem do erro, sem dados pessoais
  (telefone, CPF, conteúdo de mensagem, documento) e sem segredos.
- Todo endpoint novo recebe decorators `@nestjs/swagger`.
- Variável de ambiente nova: adicionar em `.env.example` ou
  `examples/juridico/environment.example`, com validação na inicialização.
  Nunca prefixo `NEXT_PUBLIC_` para segredos.
- Dependências: versões compartilhadas (ex.: NestJS) devem ser idênticas entre
  apps e pacotes; o teste `dependency-topology.test.ts` protege isso. Após
  alterar dependências, rode `bun install` e valide com instalação limpa.

### 6.1 Banco de dados e migrations

- Migrations versionadas: Contábil em `packages/database/prisma/migrations`;
  Jurídico em `packages/juridico-database/prisma/migrations` (Prisma, desde a
  entrega 017) e `packages/judicial-store/migrations` (schema `judicial`).
  Aditivas, sem `DROP` de dados sem decisão registrada. Mudança no schema de
  um produto não vai mais para o outro.
- Banco jurídico criado antes da entrega 017 (schema único, 44 tabelas):
  `bun run juridico:db:deploy` recusa e manda rodar
  `bun run juridico:db:migrar-separacao` (simula; `-- --executar` aplica), com
  backup verificado antes. O banco demo (`pacec-juridico-demo-db`) ainda está
  no schema antigo, de propósito: migre-o assim antes de gravar com o código
  novo.
- Nunca `prisma db push` em ambiente compartilhado.
- **Antes de aplicar migration, confirme o alvo** (host, porta e nome do banco,
  sem imprimir senha) e faça backup do banco de destino.
- No Jurídico, migrations Prisma são aplicadas com
  `bun run juridico:db:deploy`, nunca com `bun run db:deploy` (que usa o banco
  contábil).
- Proibido fora de banco descartável: `bun run db:reset`, `prisma migrate reset`,
  `bun run db:seed`, `docker compose down --volumes`, `docker volume prune`,
  `docker system prune --volumes`.
- `juridico:bootstrap` cria escritório e administrador: somente em banco
  jurídico **vazio**. `pilot:configure` somente pelo script do piloto.
- Teste em PGlite (memória) **não substitui** validação contra o PostgreSQL
  real quando a mudança envolve SQL, constraints ou índices.

---

## 7. Regras de correção de bugs

1. Causa raiz identificada e demonstrada com evidência (seção 4, item 5).
2. Escreva ou ajuste um **teste de regressão** que falharia sem a correção.
3. Aplique a correção mínima.
4. Teste o **cenário exato relatado pelo usuário**, no mesmo modo de execução
   (ex.: `bun run dev:juridico` após `bun install`, não apenas testes com o
   `node_modules` já existente).
5. Para fluxos de entrada (webhook → banco → painel), faça validação ponta a
   ponta contra a aplicação em execução e o banco real, com payload sintético
   assinado, telefone fictício e texto que não gere envio real (ex.: `SAIR`).
   Remova os dados sintéticos ao final e confirme a remoção.
6. Nunca envie mensagem real, altere webhook externo, DNS ou credencial de
   provedor sem autorização explícita.
7. Se a correção não resolver o sintoma, **não empilhe** outra alteração:
   volte à investigação.
8. Não desfaça correções/decisões anteriores sem entender o motivo delas
   (leia o commit e a documentação correspondente).

---

## 8. Testes e validação obrigatória

Toda alteração passa por testes. É inviável o responsável retestar manualmente
a cada mudança.

| Alteração                                    | Comandos mínimos                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------- |
| Qualquer                                     | `bun run format:check` e `bun run check`                                                |
| Jurídico (apps/pacotes jurídicos, auth, crm) | `bun run test:juridico` + inicialização real `bun run dev:juridico`                     |
| Banco do Jurídico (`juridico-database`)      | `bun run test:juridico` (inclui `migrate:check`) + migração de banco existente em cópia |
| WhatsApp Contábil                            | `bun run test:whatsapp`, `bun run test:whatsapp-safety`                                 |
| Fluxo comercial / processos / worker         | `bun run test:commercial`, `test:processes`, `test:worker`                              |
| Banco/repositórios                           | `bun run test:database`                                                                 |
| CRM compartilhado (`packages/crm`)           | `bun run test:crm` (PostgreSQL real; já incluído no `check`)                            |
| Dependências                                 | `bun install` limpo + `dependency-topology.test.ts` + subida real                       |

- O hook `pre-push` executa `bun run check`. **Nunca** use `--no-verify`.
- O `check` **exige Docker ligado**: `test:crm` sobe o container descartável
  `pacec-postgres-test` (`tmpfs`, porta 5433), aplica as migrações e valida a
  separação de dados entre organizações. O CRM é Prisma e depende de o escopo
  por `organizationId` ser passado em cada chamada — não há constraint que
  impeça o vazamento, como existe no schema `judicial`. Por isso a validação é
  contra PostgreSQL real e não PGlite (6.1).
- Relate os comandos executados e os resultados reais (quantidade de testes,
  falhas). Só diga "testado" para o que foi executado. Declare explicitamente o
  que **não** foi testado e por quê.
- Nova regra de negócio ou decisão fixa deve ganhar teste que a proteja (ex.:
  o isolamento de banco do Jurídico é verificado por teste).

---

## 9. Regras de implantação e operação

- A única sequência executável de operação é `docs/operations-runbook.md`.
  Piloto e produção usam projetos Compose, bancos e exposição diferentes;
  nunca adapte comando de um para o outro.
- Backup verificado antes de migrations em qualquer ambiente com dados. No
  Jurídico, `scripts/backup-juridico-postgres.ps1`: ele restaura o dump num
  banco descartável e compara a contagem de linhas de cada tabela antes de
  considerar o backup válido. Dump que não restaura é apagado, não fica na
  pasta parecendo backup. Não use `-SkipRestoreTest` antes de migration.
  `scripts/schedule-juridico-backup.ps1` transforma isso em rotina diária no
  Windows (ver runbook, "Backup automático"). Em computador pessoal, máquina
  desligada ou Docker parado significa nenhum backup naquele dia, sem aviso.
- Retenção de dados do Jurídico: prazos e expurgo na seção "Retenção de dados"
  de `docs/juridico-runtime.md`. `bun run juridico:retencao` simula por padrão;
  só altera com `--executar`, e nunca sem backup verificado antes. O prazo
  conta de `Organization.canceledAt`. O expurgo do banco **não** alcança os
  dumps em `backups/`: expurgue os vencidos junto, senão o backup mantém vivo
  o que saiu do banco.
- Depois de alterar `packages/*`, reinicie `bun run dev:juridico`. O
  `bun --watch` da API jurídica não recarrega pacotes do workspace (o worker,
  com `node --watch`, recarrega). Antes de pedir teste real, confirme pela data
  de início do processo na porta 3101 que ele roda o código novo.
- Staging/produção: `bun run db:deploy` com a configuração do destino; nunca
  `migrate dev`; deploy de staging somente por `scripts/deploy-staging.sh` com
  tag imutável.
- Hostname de webhook aponta para a entrada webhook-only (8081), nunca para o
  painel (8080). Não registrar URL de webhook com segredo em logs.
- Deploy externo, DNS, webhooks, túnel público e envio de mensagens reais
  somente após autorização e homologação.
- Não use dados reais de clientes antes de concluir a homologação do produto:
  `docs/juridico-homologation.md` (Jurídico) ou `docs/pilot-homologation.md`
  (Contábil). O roteiro do Jurídico tem 28 cenários e exige confirmação por
  escrito do responsável antes de destravar produção.
- Segredos de produção são gerados na própria VM; nunca reutilize os locais.

---

## 10. Git e entrega

- Trabalhe em branch a partir de `main`. Conventional Commits
  (`tipo(escopo): descrição`), validados por `commitlint`.
- Commits pequenos e coesos. Não use `--amend` em commit já enviado.
- **Toda entrega termina com commit, push e merge em `main`** (decisão do
  responsável, 16/09/2026), somente após a validação da seção 8 passar e a
  validação do responsável. Sem `gh` na máquina, o merge é local
  (`git merge --no-ff`) e enviado com `git push`, passando pelo hook
  `pre-push`. Fora de uma entrega, commit e push somente quando o responsável
  pedir.
- A mensagem do commit descreve o que realmente mudou. Não use "fix" para algo
  que não foi comprovado como correção.
- Nunca versionar `.env`, `.env.*` (exceto exemplos), tokens, dumps ou dados
  pessoais.
- Documentação atualizada no mesmo trabalho quando comportamento, comando ou
  configuração mudar.

---

## 11. Comunicação com o responsável

- Responda em português, de forma direta.
- Explique a causa com evidência (tabela, log, commit), não com suposição.
- Admita erros, inclusive de agentes anteriores, citando o commit.
- Decisões que pertencem ao responsável (arquitetura, desativar integração,
  mexer no outro produto, apagar dados) são perguntadas antes de executar.
- Não repita recomendações já recusadas (ex.: credenciais de escritório em env).
- Informe quando for necessário reiniciar processos, reconfigurar provedor ou
  executar algo manualmente.

### 11.1 Incidentes que originaram regras (setembro de 2026)

| Incidente                                                                                                                                                                                                        | Regra                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Commit `23133f6` juntou o banco do Jurídico ao Contábil para reaproveitar a conexão Meta. O painel jurídico passou a mostrar dados contábeis e deixou de mostrar 11 processos, 12 vínculos e 25 leads jurídicos. | 3.1, 4.8                |
| Credenciais por escritório propostas em variáveis de ambiente.                                                                                                                                                   | 3.2                     |
| Cadastro de "app Meta" criado dentro da aplicação e depois removido.                                                                                                                                             | 3.6                     |
| Leads não entravam: o callback Meta apontava para a rota contábil e o túnel estava desligado; foram feitas alterações de código sem verificar a configuração.                                                    | 4.6, 5.2                |
| Webhook jurídico convertia qualquer erro em 400 sem log.                                                                                                                                                         | 6 (nunca engolir erros) |
| Conversa criada sem `whatsappInstanceId`, impedindo resposta pelo painel; teste em memória não verificava.                                                                                                       | 6.1, 7.2                |
| Testes passaram com `node_modules` antigo; após `bun install`, versões diferentes do NestJS derrubaram a API.                                                                                                    | 6, 7.4, 8               |
| Validações relatadas como concluídas sem testar o cenário real do usuário.                                                                                                                                       | 7.4, 8                  |

---

## 12. Contradições conhecidas na documentação

Registre aqui toda contradição encontrada até que seja corrigida.

| Documento                                                            | Contradição                                                                                                                                                                            | Situação                                                                                                                                                                                                                          |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/juridico-runtime.md`, `examples/juridico/environment.example`  | Após `23133f6`, afirmavam banco e segredos compartilhados com o Contábil, contrariando 3.1.                                                                                            | Corrigido na restauração da separação.                                                                                                                                                                                            |
| `docs/entregas/002-juridico-whatsapp.md` (configuração, itens 4 e 5) | Descreve instância/segredos jurídicos por variável de ambiente; substituído pelo cadastro por escritório (3.2).                                                                        | Histórico; seguir 3.2.                                                                                                                                                                                                            |
| `docs/meta-cloud.md` (linha 3)                                       | Diz que o Jurídico tem integração independente em `packages/judicial-whatsapp`; hoje ela resolve a conexão pelo `WhatsAppInstance` do banco do próprio Jurídico.                       | Seguir 3.1 e 3.2.                                                                                                                                                                                                                 |
| `docs/context.md`                                                    | Plano histórico; estados, rotas e comandos podem não refletir a implementação.                                                                                                         | Não operacional.                                                                                                                                                                                                                  |
| `packages/pacec-eproc-collector/README.md`                           | Partes descrevem o POC antigo (Whisper/Tesseract).                                                                                                                                     | Seguir o código e a seção "Captcha".                                                                                                                                                                                              |
| `pacec-juridico-db`                                                  | Container do banco jurídico existe fora do `docker-compose.yml`.                                                                                                                       | Resolvido para implantação: `docker-compose.juridico.yml` tem banco próprio. O container avulso continua no desenvolvimento local; migrar os dados é passo deliberado, com backup (ver runbook, "PACEC Jurídico: pilha própria"). |
| `docs/entregas/003-juridico-separacao-atendimento-whatsapp.md`       | Diz que o `whatsappInstanceId` na conversa "permite responder pelo painel". A resposta digitada no painel ia para a outbox do Contábil, que o Jurídico não consome, e não era enviada. | Corrigido na entrega 019: a resposta do painel entra em `judicial.deliveries` como `PANEL_REPLY`. Falta o teste com o número real.                                                                                                |
| Banco contábil (`WhatsAppInstance`) e `.env`                         | O aplicativo Meta `aplicativo jurídico de teste` (número de teste) estava cadastrado também no Contábil, com o mesmo `META_APP_SECRET`.                                                               | Removido do Contábil em 15/09/2026.                                                                                                                                                                                               |
