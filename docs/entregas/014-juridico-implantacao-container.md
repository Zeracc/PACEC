# Entrega 014 — implantação em container, backup verificado e separação de dados

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`operations-runbook.md`](../operations-runbook.md),
> [`juridico-runtime.md`](../juridico-runtime.md),
> [`problemas-recorrentes.md`](../problemas-recorrentes.md).

Status: implementado e verificado com a pilha em execução entre 18 e
22/09/2026. **Pendente de validação do responsável.** Uma migration nova e
aditiva (`Organization.canceledAt`); nenhum dado apagado, nenhuma mensagem
enviada, nenhum webhook externo alterado.

Produto afetado: **Jurídico** e o pacote compartilhado `@pacec/crm`. Nada do
Contábil foi publicado nem alterado no comportamento; o `tsconfig.json` da raiz
e o `packages/crm` são compartilhados e estão descritos abaixo.

## Pedido

Preparar o Jurídico para produção, operando vários escritórios numa única
instância, com **garantia de separação dos dados**. Antes disso, cobrir por
teste os cenários do roteiro de homologação e criar o backup do banco.

## Contexto que mudou o desenho

`docs/pilot-homologation.md` é o roteiro do **Contábil**: fala de
`ALLOW_PILOT_CONFIGURATION`, `scripts/start-pilot.ps1`, projeto Compose
`pacec-pilot` e "serviço de abertura de empresa". Três dos 18 cenários (12, 13
e 14 — follow-up e nutrição) **não existem** no Jurídico desde a
[entrega 009](009-juridico-remover-acompanhamentos.md). A cobertura foi feita
sobre o equivalente jurídico de cada cenário, mantendo a numeração.

O cenário 5 pede o evento `LeadCreated`. Ele **não se aplica**: o fluxo
jurídico não usa a outbox contábil (guardrails 3.3). O equivalente coberto é o
lead nascer com origem `WHATSAPP` na primeira etapa do funil.

## O que foi feito

### 1. Separação de dados entre escritórios

O schema `judicial` impede vazamento no banco, com chave estrangeira composta
`(organization_id, id)`. O `@pacec/crm` **não**: depende de cada método passar
o escopo, sem constraint que force. E o pacote não tinha **nenhum** teste,
apesar de o Jurídico carregar sete controllers dele.

`packages/crm/src/isolation.integration.test.ts` cobre, contra PostgreSQL real,
dois escritórios completos: Leads, Conversas, Equipe, Agenda, Notificações,
Funil e indicadores. Onze testes, 39 asserções.

PGlite não foi usado porque o CRM é Prisma e o guardrails 6.1 exige PostgreSQL
real quando a validação depende do banco.

### 2. Backup verificado do banco jurídico

`scripts/backup-juridico-postgres.ps1` faz o dump de `pacec_juridico` e **prova
que ele restaura**: recria o banco descartável `pacec_juridico_restore_test`,
restaura ali e compara a contagem exata de linhas de cada tabela com a origem.
Divergência derruba o comando, imprime a tabela divergente e apaga o dump.

Até aqui os backups eram feitos à mão e registrados nas entregas 003 a 010.

### 3. Retenção de dados

Definida pelo responsável em 18/09/2026 e registrada em
`docs/juridico-runtime.md`: cadastro principal 5 anos após o cancelamento, log
de acesso 6 meses, dados de processos de terceiros no máximo 30 dias.
`bun run juridico:retencao` aplica os prazos a partir de
`Organization.canceledAt` (simula por padrão; altera com `--executar`), e a
tela **Escritórios** grava essa data. O expurgo não é agendado e não alcança
os dumps em `backups/`, que precisam ser expurgados junto.

### 4. Implantação em container

- `apps/juridico-api/Dockerfile`, `apps/juridico-web/Dockerfile`,
  `apps/juridico-worker/Dockerfile`;
- `docker-compose.juridico.yml`, pilha própria com nome `pacec-juridico`;
- `deploy/nginx.juridico.conf`, com painel e API na mesma origem na porta 8090
  e entrada **somente de webhook** na 8091;
- `JURIDICO_API_HOST` torna configurável o bind que estava fixo em
  `127.0.0.1`, o que deixava a API inalcançável dentro de um container.

O worker usa a imagem oficial do Playwright porque é o único processo que abre
navegador; a versão da tag acompanha o `playwright` dos coletores.

**Nada do Contábil entra nas imagens.** A primeira versão fazia `COPY . .` com o
`.dockerignore` da raiz e levava `apps/api`, `apps/web`, `apps/worker` e
`apps/ocr` junto — segredos e dumps já ficavam de fora, o código contábil não.
Cada Dockerfile jurídico tem agora o seu `Dockerfile.dockerignore`, que deixa
do Contábil só o `package.json` de cada app, exigido pelo lockfile do monorepo.
Conferido dentro das três imagens em 21/09/2026: sem código contábil, sem
`docs/`, sem nenhum arquivo `.env*`; a pilha sobe e responde `/api/health` e
`/login`. As dependências de terceiros dos apps contábeis ainda são
instaladas, porque `bun install` instala o workspace inteiro.

`apps/juridico-api/src/docker-images.test.ts` protege a regra no `check`, sem
Docker: os três arquivos de exclusão iguais, o código contábil e os `.env*`
de fora, o Compose usando esses Dockerfiles. Verificado por mutação — tirar
`apps/api/**` de uma das imagens faz o teste falhar.

**As guardas de `NODE_ENV=production` continuam ativas** na API e no worker.
Nenhuma imagem define production, e o Compose força `staging`. A pilha sobe e
funciona assim.

## Defeitos encontrados ao rodar a pilha

Dois erros engolidos, do mesmo tipo do incidente de setembro (guardrails 6):

1. `apps/juridico-api/src/error.filter.ts` convertia qualquer erro
   desconhecido em 500 genérico **sem log nenhum**. Um 500 em produção ficaria
   sem causa. Passou a registrar evento, código e mensagem — sem a URL, que
   carrega o segredo do webhook, e sem o `detail` do PostgreSQL, que traz
   valores de coluna. Coberto por `error.filter.test.ts` (4 testes).
2. `apps/juridico-worker/src/main.ts` logava a string
   `JUDICIAL_WORKER_TICK_FAILED` sem causa, a cada 2 segundos. Passou ao mesmo
   formato dos outros ticks.

E uma causa raiz que explicava falhas antigas: o `tsconfig.json` da raiz não
declarava `experimentalDecorators`, então o comportamento dependia do diretório
de onde se rodava. Isso **derrubava a API dentro do container**. Registrado em
`docs/problemas-recorrentes.md`, item 11, com os itens 12 e 13.

## Verificações executadas

| Verificação                                  | Resultado                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------- |
| `bun run format:check`                       | todos os arquivos no padrão                                                             |
| `bun run check`                              | exit 0                                                                                  |
| `test:juridico`                              | 150 pass / 0 fail (26 arquivos)                                                         |
| `@pacec/juridico-api test`                   | 19 pass / 0 fail (7 arquivos)                                                           |
| `test:crm`                                   | 11 pass / 0 fail (39 asserções)                                                         |
| `docker compose config` e `nginx -t`         | válidos                                                                                 |
| Build das três imagens                       | exit 0                                                                                  |
| Pilha completa em execução                   | db, api e web `healthy`; worker e nginx no ar                                           |
| `/api/health` pela porta 8090                | `{"status":"ok","product":"juridico"}`                                                  |
| `/login` pela porta 8090                     | 200, título "PACEC Jurídico"                                                            |
| Porta 8091: `/`, `/login`, `/api/auth/login` | 404 com `X-PACEC-Edge: webhook-only`                                                    |
| Porta 8091: `GET` na rota de webhook         | 403 (só `POST` passa); `PUT` no Meta 403                                                |
| Backup a partir do container removido        | recriou, migrou e conferiu 56 tabelas                                                   |
| `-KeepDays` em pasta descartável             | apagou só os dumps jurídicos vencidos; dump do Contábil, `.txt` e dump recente intactos |

Cada correção foi verificada por mutação — quebrar o escopo de
`UserRepository.findById` e de `LeadRepository.findDetails` faz a suíte falhar;
apagar linhas na cópia restaurada faz o backup falhar apontando a tabela.

## O que **não** foi testado

- Nenhum envio real de WhatsApp, nenhuma consulta real a tribunal.
- O worker subiu e ficou estável, mas **não processou** consulta, varredura do
  DJEN nem entrega — o banco do teste estava vazio.
- Cloudflare Tunnel, domínio e Access: nada foi configurado nem apontado.
- A pilha rodou no Windows com Docker Desktop, não numa VM Linux.
- O painel foi verificado por HTTP (título e health), não por navegação com
  sessão.
- ~~`format:check` reprovando por CRLF~~ — resolvido com `.gitattributes`
  (item 13 dos problemas recorrentes), autorizado pelo responsável em
  21/09/2026.

## Como reverter

Os arquivos novos são todos aditivos: apagar os três `Dockerfile`,
`docker-compose.juridico.yml`, `deploy/nginx.juridico.conf`,
`scripts/backup-juridico-postgres.ps1`,
`packages/crm/src/isolation.integration.test.ts` e
`apps/juridico-api/src/error.filter.test.ts`.

Reverter o `test:crm` do `check` no `package.json` se não quiser exigir Docker
no `pre-push`. `JURIDICO_API_HOST` tem o loopback como padrão, então removê-lo
não muda o comportamento local. As correções de log e o `tsconfig.json` da raiz
devem permanecer: sem elas a API não sobe em container e os 500 voltam a ficar
sem causa.

## Pendente antes de produção

1. ~~Agendar o backup~~ — feito: `scripts/schedule-juridico-backup.ps1`
   registra a tarefa diária, e o backup ganhou `-KeepDays` para podar dumps
   antigos depois de o novo estar verificado. **Não executei o agendamento**:
   mexer no agendador da máquina é decisão do responsável.
2. ~~Implementar o expurgo da retenção~~ — feito: `bun run juridico:retencao`,
   com `Organization.canceledAt` (migration `20260921170408_...`) como marco
   dos prazos. Simula por padrão. **Falta a tela para cancelar um
   escritório**: hoje a data é gravada no banco à mão.
3. ~~Tela de cancelamento~~ — feita: **Escritórios**, só para o dono do
   sistema, com confirmação pelo nome e auditoria. É a única tela que cruza a
   fronteira entre escritórios, e um teste prova que ela não devolve dado de
   cliente alheio. Aprovada pelo responsável em 21/09/2026, com a condição
   de não haver vazamento de acesso entre escritórios (guardrails 3.2); o
   teste fixa os campos das três rotas — listar, encerrar e reativar.
4. Limite de tentativas de login ainda é `Map` em memória
   (`apps/juridico-api/src/main.ts`): com mais de uma réplica da API, o limite
   se multiplica.
5. Armazenamento documental externo do Jurídico continua indefinido.
6. Concluir `docs/pilot-homologation.md` com pessoas e registrar as evidências.
7. Só então destravar `NODE_ENV`, subir o túnel e repontar o callback Meta —
   cada um com autorização por escrito.
