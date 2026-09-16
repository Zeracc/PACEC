# Entrega 004 — catálogo de serviços e agendamento pelo WhatsApp jurídico

Status: implementado e validado localmente em 15/09/2026, contra o banco
jurídico real, com dados sintéticos e sem envio de mensagem real. Pendente de
validação com o número real do escritório. Sem publicação em produção.

Branch: `feat/juridico-catalogo-servicos`, criada a partir de `main` (`9bd54c5`).

## Contexto

A aba Configurações do Jurídico era uma cópia da tela do Contábil
(`1a44b88`): oferecia Serviços, Checklists documentais, Templates e Sequências
de follow-up. No Jurídico, a maior parte dessas seções não salvava nada — as
rotas de escrita (`POST /services`, `POST /services/:id/prices`,
`POST /services/:id/document-requirements`, `PATCH /service-document-requirements/:id`)
só existem em `apps/api` (Contábil). Templates e sequências até gravavam, mas
nada no Jurídico os consome: o worker jurídico só consulta processos e entrega
mensagens.

O menu do WhatsApp jurídico era fixo em duas opções (`731997c`), sem relação
com serviço algum. O responsável pediu um catálogo de serviços de consultoria
que leve a um agendamento, administrado **somente pelo dono do sistema**.

## Decisões

| Decisão                                                                  | Motivo                                                                                                                                                                |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O catálogo usa a tabela `Service` que já existe no banco jurídico        | Não criar cadastro paralelo ao que existe (guardrails 3.6). Nenhuma migration nova.                                                                                   |
| Acesso pela variável `JURIDICO_SYSTEM_ADMIN_USER_IDS` do `.env.juridico` | `OWNER` e `ADMIN` têm as mesmas permissões e a tela Equipe permite trocar papéis: um papel novo seria auto-concedível pelo painel. A lista só é editável no servidor. |
| O agendamento é feito pelo próprio bot, não por pedido à equipe          | Decisão do responsável. O horário sai do horário de atendimento da organização, da duração e da antecedência do serviço.                                              |
| Cálculo de horários em `@pacec/scheduling` (`BusinessCalendar`)          | A agenda do painel já usava esse pacote; o bot não fala Prisma. Adição aditiva (`slots`, `canHost`), sem alterar o comportamento existente do Contábil.               |
| A escolha viaja no id da opção (`judicial:slot:<serviço>:<epoch>`)       | Evita estado de sessão no servidor. O horário é revalidado na hora de gravar.                                                                                         |

## O que mudou

### 1. Catálogo (somente o dono do sistema)

- `apps/juridico-api/src/system-admin.ts`: lê `JURIDICO_SYSTEM_ADMIN_USER_IDS`
  (UUIDs separados por vírgula) e recusa qualquer outro usuário com 403.
- `apps/juridico-api/src/judicial-services.controller.ts`:
  - `GET /judicial-services/access` — qualquer usuário autenticado; responde se
    ele administra o catálogo (o painel usa isso para exibir ou esconder o menu);
  - `GET /judicial-services` — lista o catálogo e informa se o horário de
    atendimento está configurado;
  - `POST /judicial-services` e `PATCH /judicial-services/:id` — cadastro,
    alteração e ativação/desativação. Toda alteração grava `AuditLog`.
- Nome (24 caracteres) e descrição (72) seguem os limites de lista da Meta,
  definidos uma única vez em `packages/judicial/src/messaging.ts`.
- Painel: nova tela **Catálogo** (`apps/juridico-web/app/(authenticated)/catalog`),
  visível apenas para o dono do sistema. Avisa quando o horário de atendimento
  não está configurado.

### 2. Configurações do Jurídico, limpa

Ficaram Organização (fuso e horário de atendimento), Conectar WhatsApp e
Segurança do WhatsApp. Saíram Serviços do Contábil, Checklists documentais,
Templates, Sequências de follow-up, os campos de follow-up pós-fechamento e o
botão de reabrir circuito, cuja rota (`/whatsapp-instances/:id/circuit/reset`)
não existe na API jurídica. O texto que dizia que a conexão "também será usada
pelo PACEC Jud" era resquício do banco compartilhado e foi corrigido.

### 3. Atendimento pelo WhatsApp

- O menu ganha **Agendar consultoria** quando há serviço ativo **e** horário de
  atendimento configurado. Sem isso, o menu segue com duas opções.
- Escolher a opção lista até 10 serviços ativos; escolher um serviço lista até
  10 horários livres; escolher um horário grava a reunião na Agenda.
- O agendamento vincula lead, conversa, contato e serviço, move a conversa para
  `MEETING_SCHEDULED`, preenche `Lead.serviceId` quando vazio, notifica os
  usuários ativos (`JUDICIAL_APPOINTMENT_SCHEDULED`) e registra
  `WHATSAPP_APPOINTMENT_SCHEDULED` em `judicial.audit`.
- **Revalidação na gravação**: horário de atendimento, alinhamento de 30
  minutos, antecedência mínima e conflito com outra reunião. O bloqueio usa a
  mesma chave do painel (`appointments:<org>`), então painel e bot nunca marcam
  o mesmo horário.
- Uma conversa com reunião futura não marca outra: o bot responde qual é o
  horário já marcado.
- Número digitado (provedores que mostram o menu como texto) é resolvido contra
  as opções da última mensagem enviada àquele remetente, gravadas em
  `judicial.deliveries.interactive`. `SAIR` continua prevalecendo sobre tudo.
- `packages/judicial-whatsapp`: o envio passou a respeitar `presentation` e
  `listButton`; antes forçava botões, o que quebraria listas com mais de três
  opções.

### 4. Ajustes após a primeira validação (16/09/2026)

Simulando o fluxo com a configuração real do escritório apareceram três
problemas, todos corrigidos:

- **Salvar não mudava o estado do WhatsApp.** A linha do serviço tinha dois
  controles: o Salvar gravava os campos e um botão separado alternava o estado,
  então cliques repetidos levavam o estado de ida e volta. Hoje um único Salvar
  grava tudo, incluindo a caixa **No WhatsApp**, com confirmação na tela e
  bloqueio de clique duplo.
- **Nome cortado no meio da palavra.** "Revisão de benefício previdenciário"
  aparecia como "Revisão de benefício pre". `shortenServiceTitle` corta na
  palavra inteira e marca com reticências ("Revisão de benefício…"); a lista do
  catálogo avisa quando um nome já cadastrado passa de 24 caracteres.
- **Todos os horários no mesmo dia.** A lista oferecia 10 horários seguidos do
  primeiro dia. `BusinessCalendar.slots` ganhou `maxPerDay`, usado com 3 pelo
  atendimento: os horários são distribuídos ao longo do expediente e cobrem
  vários dias.

Também entrou a **Prévia do WhatsApp** na tela Catálogo
(`GET /judicial-services/preview`): mostra saudação, botões, lista de serviços
e horários exatamente como o cliente veria, montados pelo mesmo código que
responde no WhatsApp (`JudicialMessagingStore.preview`), sem enviar nem gravar
nada. A prévia se atualiza a cada serviço salvo.

## Verificações executadas

| Verificação                                               | Resultado                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| `bun run check` (lint, tipos, `test:juridico`, build)     | 20/20 tarefas                                                      |
| `bun run test:juridico`                                   | 60 testes aprovados, 0 falhas, mais 5 testes da API jurídica       |
| Validação ponta a ponta contra o PostgreSQL jurídico real | 9 verificações aprovadas; dados sintéticos removidos (0 restantes) |
| `bun install` limpo antes dos testes                      | 621 instalações conferidas, sem mudanças                           |

Testes novos:

| Arquivo                                             | Cobre                                                                                         |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `packages/judicial/src/messaging.test.ts`           | menu com e sem catálogo, ids de serviço e horário, número digitado, limites da Meta           |
| `packages/scheduling/src/index.test.ts`             | horários livres, antecedência, conflito, alinhamento e agenda sem horário configurado         |
| `packages/judicial-store/src/store.test.ts`         | fluxo SQL completo do agendamento, não duplicação e recusa de serviço inativo/horário vencido |
| `apps/juridico-api/src/system-admin.test.ts`        | só os ids do ambiente administram o catálogo                                                  |
| `apps/juridico-web/src/lib/catalog-service.test.ts` | validação do formulário do catálogo                                                           |

A validação ponta a ponta usou organização, usuário, contato e serviço
sintéticos, telefone impossível de entregar (`+5500000000001`) e nenhuma
instância WhatsApp, então nada foi enviado. Confirmou: menu com agendamento,
lista de serviços, lista de horários, confirmação, reunião gravada com serviço,
fuso e origem corretos, equipe notificada e ausência de reunião duplicada.

## O que NÃO foi testado

- O fluxo com o número real do escritório pelo WhatsApp. Depende de reiniciar
  `bun run dev:juridico` e de autorização para enviar mensagem real.
- As telas novas em navegador. A API foi exercida por banco e por inicialização,
  não por sessão autenticada (não tenho credenciais do painel).
- As rotas do catálogo com um usuário logado; a restrição foi verificada por
  teste unitário e pelo mapeamento das rotas na subida da API.

## Dados

- Backup do banco jurídico antes de qualquer alteração:
  `backups/pacec-juridico-20260915T203306Z.dump` (não versionado).
- Os 5 serviços que existiam (criados em 11/09) foram **desativados** a pedido
  do responsável, não apagados. Os 25 leads e os 3 agendamentos que apontam
  para eles seguem intactos.

## Operação

1. Descubra o id do usuário do dono do sistema no banco jurídico e preencha
   `JURIDICO_SYSTEM_ADMIN_USER_IDS` no `.env.juridico`.
2. Reinicie `bun run dev:juridico` — a API roda com `bun --watch`, que não
   recarrega `packages/*`.
3. Em Configurações → Organização, defina fuso e horário de atendimento. Sem
   isso o agendamento não aparece no WhatsApp.
4. Em Catálogo, cadastre os serviços e marque quais aparecem no WhatsApp.

## Reversão

Reverter os commits desta branch devolve o menu de duas opções e a tela de
Configurações anterior. Nenhuma migration foi criada e nenhum dado foi apagado;
para desfazer apenas a desativação, reative os serviços em Catálogo.
