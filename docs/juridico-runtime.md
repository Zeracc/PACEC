# PACEC Jurídico — piloto independente

## O que esta entrega permite

Instâncias próprias de painel (3100), API (3101) e worker. O painel autentica a
equipe, cadastra contatos e processos TJMG, registra autorização manual de
identidade/telefone, revoga vínculos e solicita consultas. O worker consulta
a fonte pública por número CNJ e persiste snapshots completos e comparações.
Não usa CPF como prova de identidade.

A consulta por WhatsApp e o resumo factual estão implementados e aguardam
homologação real. Veja [entrega 002](entregas/002-juridico-whatsapp.md) para
configuração, critérios de aceite e reversão. Agenda/OCR no painel jurídico,
atendimento geral e publicação de produção ainda estão pendentes.
O worker deste produto não consome a outbox contábil nem inicia OCR contábil.
NODE_ENV=production é recusado nesta fase de homologação.

Ao receber a primeira mensagem, o webhook jurídico também cria ou reaproveita
o contato no CRM, registra um lead `NEW` na primeira etapa do funil e abre a
conversa para atendimento. Isso torna a entrada visível imediatamente em
Painel, Clientes, Funil e Conversas, sem conceder acesso a processo algum. A
migration `005_crm_inbound_sync.sql` recupera remetentes recebidos antes dessa
sincronização.

O WhatsApp jurídico resolve `UAZAPI` ou `META_CLOUD` pelo cadastro
`WhatsAppInstance` do escritório **no banco jurídico**. Phone Number ID, WABA,
token criptografado, versão da Graph API e template jurídico opcional são
cadastrados em Configurações > Conectar WhatsApp do painel jurídico. Para Meta,
o callback é `https://SEU_HOST/webhooks/juridico/meta`; o GET usa o
`META_WEBHOOK_VERIFY_TOKEN` e o POST valida a assinatura com o
`META_APP_SECRET` do aplicativo Meta do Jurídico. Esses segredos e a
`ENCRYPTION_KEY` ficam em `.env.juridico`, são próprios do Jurídico e não são
repetidos por escritório. Um aplicativo Meta tem uma única URL de callback e
atende um único produto.

Mensagens que não são comandos recebem uma saudação com o nome do escritório e
os botões **Consultar processo** (mesmo fluxo de `CONSULTAR`) e **Falar com
a equipe**. Um terceiro botão, **Agendar consultoria**, aparece quando o
escritório tem serviço ativo no catálogo e horário de atendimento configurado:
o cliente escolhe o serviço, escolhe um horário livre e a reunião entra na
Agenda, com lead, conversa e serviço vinculados. O horário é revalidado na
gravação (horário de atendimento, antecedência e conflito), sob a mesma trava
que o painel usa para agendar. Uma conversa com reunião futura não marca outra.
Ver [entrega 004](entregas/004-juridico-catalogo-servicos.md).

O catálogo fica em **Catálogo**, no painel, e só aparece para os usuários
listados em `JURIDICO_SYSTEM_ADMIN_USER_IDS` do `.env.juridico` — o responsável
pelo escritório não cadastra serviços. A variável fica no ambiente, e não no
banco, porque papéis (`OWNER`/`ADMIN`) podem ser trocados pelo próprio painel
em Equipe. Os serviços usam a tabela `Service` do banco jurídico; não há
cadastro paralelo.

Ao pedir a equipe, a conversa fica `WAITING_HUMAN` com
`humanRequestReason=JUDICIAL_TEAM_REQUESTED`, os usuários ativos recebem uma
notificação única e, por 24 horas, textos livres aguardam a equipe sem repetir o
menu. `CONSULTAR` e `SAIR` continuam funcionando. Em provedores que exibem o
menu como texto, o cliente pode responder `1` ou `2`. A migration
`008_delivery_interactive.sql` guarda os botões de cada resposta.

Cada resposta automática também é gravada como mensagem `OUTBOUND` da conversa
do painel (texto ou `INTERACTIVE`, com as opções em `rawPayload`). Os eventos
de status da Meta atualizam essa mensagem para entregue, lida ou falha; envios
recusados ou incertos aparecem como falha com o código do provedor.

Dentro da janela de 24 horas, o worker responde com texto livre. Fora dela,
exige o template `UTILITY` opcional configurado na conexão do escritório; ele
precisa estar aprovado e no idioma configurado. Sem template aprovado, a
entrega fica `BLOCKED`, cria uma pendência humana e não é enviada
automaticamente.

## Estrutura

- apps/api, apps/web, apps/worker: produto contábil existente.
- apps/juridico-api: composição jurídica NestJS, sem módulos contábeis.
- apps/juridico-web: painel jurídico Next.js.
- apps/juridico-worker: fila exclusiva de consultas.
- packages/auth: autenticação compartilhada; arquivos antigos são reexports.
- packages/judicial: contratos, autorização e comparação.
- packages/judicial-store: tabelas e repositório judicial no PostgreSQL.
- packages/tjmg-collector: navegador Playwright, sem runner de testes.
- packages/djen-collector: consulta de intimações do DJEN por OAB, sem
  navegador; varredura no worker com `JURIDICO_ENABLE_DJEN=true`. Ver
  [entrega 005](entregas/005-juridico-intimacoes-djen.md). Intimação nova de
  processo cadastrado gera alerta do processo, pede consulta ao tribunal e
  permite ao advogado aprovar um aviso ao cliente (responda VER → resumo
  revisado). `bun run juridico:ensaio` grava uma publicação sintética para
  conferir esse fluxo sem esperar uma intimação real, e `... limpar` remove.
  Ver [entrega 006](entregas/006-juridico-intimacao-processo.md). Para gravar
  vídeo do fluxo, com processo e textos apresentáveis,
  `bun run juridico:ensaio-conteudo`
  ([entrega 013](entregas/013-juridico-ensaio-conteudo.md)).

Cada produto tem banco, domínio, instância WhatsApp e segredos próprios
(`docs/deployment-separation.md` e `guardrails.md`, seção 3.1). O schema public
do banco jurídico recebe as migrações existentes para reutilizar Organization,
User, Session, Contact e auditoria. Isso cria também tabelas operacionais
atualmente não utilizadas pelo Jurídico; não registra APIs contábeis nem
compartilha registros com o banco contábil. As tabelas de processos ficam no
schema `judicial`, instalado apenas no banco jurídico.

O runtime jurídico carrega somente `.env.juridico` e recusa iniciar
(`JURIDICO_MUST_NOT_SHARE_CONTABIL`) quando o banco, a `ENCRYPTION_KEY`, o JWT
ou o token de verificação Meta coincidem com o `.env` contábil.

## Inicialização local (PowerShell)

O banco jurídico local é o container `pacec-juridico-db` (`127.0.0.1:5544`,
banco `pacec_juridico`). Ele não faz parte do `docker-compose.yml` e não sobe
com `bun run db:up`. Não aponte os comandos seguintes ao banco do PACEC
Contábil.

1. Copie examples/juridico/environment.example para .env.juridico.
2. Preencha as duas URLs com o mesmo banco jurídico e escolha segredos próprios.
3. Execute na raiz:

```powershell
bun install
docker start pacec-juridico-db
bun run juridico:db:deploy
bun run juridico:migrate
bun run juridico:bootstrap   # somente em banco jurídico vazio
bunx playwright install chromium
bun run dev:juridico
```

`juridico:db:deploy` e `juridico:migrate` exibem o banco de destino antes de
migrar. Faça backup antes de migrar um banco com dados. Nunca use
`bun run db:deploy` para o Jurídico: esse comando migra o banco contábil.

O `juridico:db:deploy` aplica as migrations de `packages/juridico-database`, o
schema próprio do Jurídico (28 tabelas, entrega 017). Um banco criado antes
disso, pelo schema único, é recusado: faça o backup verificado e rode
`bun run juridico:db:migrar-separacao` (simula, mostra as tabelas do Contábil
que saem e quantas linhas têm) e depois `bun run juridico:db:migrar-separacao -- --executar`.

O bootstrap cria um escritório e um administrador; use uma única vez.
Não use o seed contábil para configurar este produto.
Acesse http://localhost:3102. O Swagger está em http://localhost:3101/docs.
O dev contábil continua usando bun run dev; ele não inicia as apps jurídicas.
Para evitar conflito de cookies em desenvolvimento, use os painéis em perfis
de navegador diferentes. Na implantação futura, use domínios distintos.

## Homologação

1. Entre com o administrador criado.
2. Cadastre um contato e um processo autorizado para teste.
3. Após verificar por meio confiável a identidade e o telefone, marque a
   confirmação e aprove o vínculo no processo.
4. Clique em Consultar e atualize os resultados após o worker terminar.
5. Repita: sem mudança da fonte, a comparação deve indicar Sem novidades.
6. Revogue o vínculo e confirme que não permite outra consulta.
7. Confira isolamento entre escritórios e rejeição de leitura sem sessão.

O formulário permite registrar a confirmação feita pela equipe; não executa
verificação documental automática. Não ofereça essa aprovação ao cliente final.
A consulta por número ainda requer homologação real no TJMG; o protótipo
anterior foi homologado pelo usuário com pesquisa inicial por CPF.
Se o portal apresentar CAPTCHA, a coleta pode falhar/aguardar interação no modo
visível. Falhas nunca são gravadas como ausência de novidades.

## Persistência e execução

Solicitações têm chave idempotente, até três tentativas, intervalo de retry,
lease de 60 segundos renovado a cada 15 segundos e timeout de 180 segundos.
O worker executa uma consulta por vez. Só pode persistir resultado com lease
vigente e autorização válida. Mudança do telefone ou opt-out bloqueia o vínculo.
Revogação cancela solicitações pendentes/em execução; resultado cancelado não
substitui o histórico. Apenas snapshots completos viram referência.

Falha definitiva não é fim de linha silencioso: a consulta fica `FAILED` com o
código do erro e o painel, na tela do processo, oferece **Tentar novamente** —
a mesma consulta volta à fila (mesma chave idempotente, tentativas zeradas),
sem criar outra linha no histórico. Pedir consulta enquanto já existe uma em
andamento para o processo não cria fila duplicada: o painel avisa que o
resultado aparecerá em Consultas quando o worker terminar.

Mensagem que não chega ao cliente vira alerta em **Alertas**, com **Ver
processo**, para o advogado abrir o processo e tentar o contato manual
(entrega 010). A seção Processos → Respostas pelo WhatsApp não existe mais.
No cartão da intimação, aviso `FAILED`, `BLOCKED` (faltou template aprovado)
ou `CANCELED` pode ser aprovado de novo, e aviso `UNKNOWN` (envio incerto) tem
**Reenviar aviso**, com um segundo clique de confirmação, porque pode já ter
chegado ao cliente — nunca é repetido sozinho (guardrails 3.4). A rota
`POST /judicial/deliveries/:id/retry` continua na API. O reenvio só muda o
estado: quem revalida concessão, opt-out e janela de 24 horas continua sendo o
worker, imediatamente antes de enviar. Cada reenvio fica em
`judicial.audit` (`QUERY_RETRIED`, `WHATSAPP_REQUEUED`) com o autor, e a
conversa do painel mostra uma mensagem só por entrega, atualizada com o
resultado da última tentativa.

Documentos ficam como texto no snapshot JSONB nesta fase. Não há armazenamento
documental externo jurídico; definir antes da produção. A API de leitura atual
é exclusiva para equipe autenticada. O envio ao cliente revalida a concessão
imediatamente antes da tentativa e mantém estado de entrega separado do estado
de coleta.

## Retenção de dados

Definida pelo responsável em 18/09/2026. Os prazos contam a partir do
cancelamento da conta do escritório, exceto o log de acesso, que conta do
próprio registro.

| Categoria                                     | Exemplos                          | Prazo                                           |
| --------------------------------------------- | --------------------------------- | ----------------------------------------------- |
| Cadastro principal                            | OAB, CPF, telefone, nome          | 5 anos após o cancelamento                      |
| Log de acesso                                 | IP, data e hora de login          | 6 meses                                         |
| Dados de processos dos clientes do escritório | arquivos e snapshots de terceiros | imediato, no máximo 30 dias após o cancelamento |

O prazo mais curto é o dos dados de terceiros: são processos dos clientes do
escritório, não do escritório, e o PACEC é apenas custodiante. O cadastro
principal fica mais tempo porque sustenta auditoria e obrigações do contrato.

O prazo conta a partir de `Organization.canceledAt` (migration
`20260921170408_organization_canceled_at`). Escritório ativo tem a coluna nula e
nunca entra no expurgo.

### Encerrar um contrato

Tela **Escritórios** no painel, visível apenas para os ids de
`JURIDICO_SYSTEM_ADMIN_USER_IDS` — o escritório não encerra a si mesmo, porque
isso agendaria a exclusão dos dados dos clientes dele. Encerrar exige digitar o
nome do escritório exatamente como aparece, aceita um motivo opcional e grava
`OFFICE_CANCELED` na auditoria do escritório encerrado, com o autor de fora.
**Reativar** zera a contagem, mas não devolve o que o expurgo já removeu.

É a única tela que cruza a fronteira entre escritórios, e de propósito: ela
administra a contratação, não o conteúdo. As rotas `/judicial-offices` devolvem
nome, slug, datas e contagem de usuários, e nunca processo, lead, conversa,
contato ou mensagem de outro escritório — coberto por
`apps/juridico-api/src/judicial-offices.test.ts`.

### Expurgo

```powershell
bun run juridico:retencao              # simulação: conta e não altera nada
bun run juridico:retencao --executar   # aplica, depois de backup verificado
```

Simula por padrão. Sem `--executar` o script só imprime o que sairia, por
escritório e por categoria.

O que cada prazo faz:

- **Log de acesso**: apaga o `ipAddress` de `AuditLog` com mais de 6 meses e
  **preserva a linha**. O IP é o dado pessoal; ação, autor e data continuam,
  porque a trilha de auditoria não é descartável (decisão do responsável,
  18/09/2026).
- **Processos de terceiros (30 dias)**: remove o conteúdo do schema `judicial`
  do escritório — consultas, snapshots, vínculos, intimações, entregas e
  recebimentos. `judicial.audit` e `judicial.lawyer_oabs` **não** saem nesta
  fase, e o expurgo fica registrado na própria trilha como
  `RETENTION_PURGED_CASE_DATA`.
- **Cadastro principal (5 anos)**: remove a organização inteira, e o
  `ON DELETE CASCADE` leva usuários, contatos, OABs e a auditoria.

Os dumps em `backups/` guardam os mesmos dados: expurgue os vencidos também,
senão um backup antigo mantém vivo o que saiu do banco. O backup agendado com
`-KeepDays` cuida disso.

## Backup do banco jurídico

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-juridico-postgres.ps1
```

Faz o dump de `pacec_juridico` (schemas `public` e `judicial`) e **prova que ele
restaura**: recria o banco descartável `pacec_juridico_restore_test` no mesmo
container, restaura o dump ali e compara a contagem exata de linhas de cada
tabela com a origem. Diferença em qualquer tabela derruba o comando, imprime
quais divergiram e apaga o dump — um arquivo que não restaura não fica na pasta
parecendo backup. O banco descartável é removido sempre, inclusive quando
falha, e a origem nunca é escrita.

Rode antes de qualquer migration no banco jurídico (guardrails 9). O dump sai
em `backups/` (fora do versionamento), com o SHA256 no final. Ele contém dados
pessoais em claro: copie para local criptografado fora deste computador.

`-SkipRestoreTest` pula a verificação. Só para dump rápido em banco sem dado
real; nunca para o backup que antecede uma migration.

## Verificações

```powershell
bun run --filter @pacec/judicial test
bun run --filter @pacec/juridico-worker test
bun run --filter @pacec/judicial-store test
bun run --filter @pacec/juridico-auth test
bun run --filter @pacec/djen-collector test
bun run check
```

Os testes SQL usam PGlite em memória e aplicam as migrações reais, sem exigir
banco externo. PGlite usa uma conexão só, então não mede disputa entre
processos; para isso existe:

```powershell
bun run juridico:concorrencia
```

Cria o banco descartável `pacec_juridico_conc` no mesmo servidor do jurídico,
aplica as migrations reais e mede, com várias conexões: pedidos simultâneos de
processos diferentes e do mesmo processo, chave idempotente em paralelo, três
workers disputando a fila, retentativa até a falha definitiva, consulta
abandonada por worker morto (lease vencida), webhook entregue várias vezes,
despacho simultâneo da fila de saída e reprocessamento pelo painel clicado em
duplicidade (consulta que falhou e reenvio de envio incerto). Não toca `pacec_juridico` e não envia
mensagem; apaga o banco ao final
(`packages/judicial-store/src/teste-concorrencia.ts`).

Ainda é necessário homologar CAPTCHA e coleta com outros processos, e o envio
por template fora da janela de 24 horas.
