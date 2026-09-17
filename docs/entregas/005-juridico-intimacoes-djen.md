# Entrega 005 — intimações do DJEN por OAB

Status: implementado e validado localmente em 16/09/2026, contra o banco
jurídico real com dados sintéticos e contra a API real do DJEN somente em
leitura. Nenhuma comunicação real gravada em banco e nenhuma mensagem enviada.
Sem publicação em produção. Varredura desligada por padrão
(`JURIDICO_ENABLE_DJEN=false`).

Branch: `feat/juridico-djen-intimacoes`, criada a partir de `main` (`4505fcf`).

## Contexto

O escritório acompanha processos pelo número CNJ (PJe e eproc, entregas 001 a
003). O responsável pediu também a consulta do `comunica.pje.jus.br` — o
Diário de Justiça Eletrônico Nacional (DJEN) e a Plataforma Nacional de
Editais do CNJ —, **para todo o Brasil e não só Minas**, com cada advogado
tendo a própria OAB vinculada ao acesso, e **desacoplado** do que já existe
para eproc e PJe.

A pergunta é de outra natureza: não "o que há no processo X", mas "o que foi
publicado para o advogado Y". A fonte é uma API pública do CNJ
(`https://comunicaapi.pje.jus.br/api/v1/comunicacao`), sem credencial, sem
navegador e sem captcha.

## O que a medição da API mostrou

Tudo medido contra a API real em 16/09/2026. Cada item virou teste com dados
sintéticos em `packages/djen-collector/src/client.test.ts`.

- **Brasil inteiro é o caso barato.** Omitir `siglaTribunal` consulta os 118
  tribunais numa requisição. Para a OAB de teste, 30 dias: 151 comunicações em
  14 tribunais; só TJMG: 97.
- **Várias siglas numa chamada não funcionam**: `siglaTribunal=TJMG,TJSP`
  devolve HTTP 500 com "sistema muito ocupado"; o parâmetro repetido vale só o
  último, com HTTP 200.
- **Número de OAB não é único.** Sem `ufOab`, a consulta trouxe uma comunicação
  do TJSP de outra pessoa inscrita com o mesmo número em SP.
- **UF ou OAB inexistente devolvem HTTP 200 com lista vazia**, indistinguível de
  "sem intimação hoje".
- **O filtro compara string exata e alguns tribunais anexam sufixo**:
  `123456` não encontra `123456N`. Em 14.158 registros de advogado de 10
  tribunais, 5,2% tinham sufixo (68% no SEEU, 14% no TJSP). Para a OAB de teste,
  8 intimações do SEEU só aparecem pelo `123456N`.
- **Sufixo nem sempre é a mesma pessoa.** `N` foi a mesma pessoa em 131 de 131
  casos; `A` foi outra pessoa em 3 de 25 (ex.: o mesmo número do DF com e sem o sufixo A).
- **Nome não serve de chave**: o mesmo advogado aparece com grafias diferentes
  entre tribunais, e o PROJUDI grava "ADVOGADO NÃO CADASTRADO NO SISTEMA
  PROJUDI" com a OAB correta.
- **Limite de 20 requisições por janela**, informado em `X-RateLimit-*`; o 429
  traz `Retry-After`.

## Decisões

| Decisão                                                                                       | Motivo                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pacote novo `@pacec/djen-collector`, sem depender de `@pacec/judicial` nem dos coletores      | Pedido de desacoplamento; o contrato `JudicialCollector` é por processo e não serve para "por advogado". Zero dependência de runtime.                                                |
| Escopo nacional por padrão                                                                    | É uma requisição; restringir custa uma requisição por tribunal.                                                                                                                      |
| Identidade de OAB = número + sufixo + seccional, **confirmada pela equipe**                   | O filtro é exato e o sufixo pode ser outra pessoa. A descoberta só sugere; nada é vinculado sem `identityVerified: true`, no mesmo padrão dos vínculos de processo (guardrails 3.4). |
| OABs e comunicações no schema `judicial`, não no `User` do Prisma                             | O schema Prisma é o mesmo do banco contábil (guardrails 3.1).                                                                                                                        |
| Fila própria (`judicial.djen_sweeps`), fora de `judicial.queries`                             | `queries` exige processo e vínculo de contato aprovado por consulta; afrouxar essas chaves enfraqueceria a verificação de acesso do `claim()`.                                       |
| Primeira varredura de cada identidade é referência (30 dias), sem alerta                      | "Consulta inicial cria referência, não notifica o passado como novidade" (guardrails 3.4). Vale também para uma identidade vinculada depois.                                         |
| Falha não avança a cobertura; a próxima varredura recomeça 4 dias antes do último dia coberto | "Falha de consulta não significa ausência de novidades." Worker parado por semanas não abre buraco.                                                                                  |
| Comunicação que a API devolve sem a OAB na lista de advogados é mantida e marcada             | Um item a mais para conferir custa minutos; um a menos custa o prazo.                                                                                                                |
| O sistema **não calcula prazo**                                                               | Disponibilização não é publicação (CPC, art. 224, §2º); a contagem exige calendário de dias úteis por tribunal e comarca. A tela diz isso.                                           |
| Store exportada por subcaminho (`@pacec/judicial-store/djen`)                                 | Mantém `packages/judicial-store/src/index.ts` intocado.                                                                                                                              |

## O que mudou

### 1. `packages/djen-collector` (novo)

- `DjenClient.consultar({ oabs, periodo, escopo })`: pagina até o `count`
  anunciado ou lança `DJEN_VARREDURA_INCOMPLETA` — nunca devolve lista
  truncada. Une identidades deduplicando pelo `id` do DJEN e atribui cada
  comunicação à identidade citada.
- `descobrirIdentidades`: uma requisição por variante (número puro + 12
  sufixos observados), classificando `exata` / `provavel` / `verificar`.
- `normalizarOab`: valida as 27 seccionais, aceita "MG 123.456" e "123456/MG",
  recusa seccional escrita que contradiz a UF e nunca descarta sufixo.
- `Limitador`: auto-regulagem pelos headers de taxa; 429 com orçamento de espera
  próprio, separado do retry de falha.
- `tribunaisDefasados` a partir de `/comunicacao/tribunal`; `null` quando o
  cadastro de tribunais não pôde ser lido (com log), nunca `[]`.
- `smoke.ts`: verificação manual contra a API real, só leitura.

### 2. Banco (`packages/judicial-store/migrations/009_djen_intimations.sql`)

Aditiva e idempotente (o `migrate.ts` reaplica todos os arquivos):

- `judicial.lawyer_oabs` — identidades confirmadas, com `baseline_at`;
  índice único parcial impede a mesma OAB ativa para dois usuários do
  escritório; `CHECK` de seccional e formato.
- `judicial.djen_sweeps` — lease, falhas consecutivas, `covered_until`, último
  erro e tribunais defasados.
- `judicial.djen_communications` — única por (escritório, advogado, id DJEN);
  `baseline`, `matched_oab`, ciência.

`JudicialDjenStore` (`packages/judicial-store/src/djen.ts`): confirmação e
revogação com auditoria, `claimSweep` com `FOR UPDATE SKIP LOCKED`, gravação só
com lease vigente e só para identidades ainda ativas (revogação durante a coleta
vale), uma `Notification` por varredura com novidade
(`JUDICIAL_DJEN_COMMUNICATION`), ciência restrita ao próprio advogado para quem
não é gestor.

### 3. Worker (`apps/juridico-worker/src/djen-processor.ts`)

Processador e tick próprios (5 s), sem compartilhar execução com a fila de
processos nem com as entregas de WhatsApp. Consulta identidades com e sem
referência separadamente, usa a data civil de Brasília, renova lease a cada
15 s, timeout de 10 min. Log de falha só com ids internos e código — mensagens
de `DjenError` citam a OAB e ficam fora do log.

Variáveis novas (validadas na subida do worker, documentadas em
`examples/juridico/environment.example`):

- `JURIDICO_ENABLE_DJEN` — padrão `false`.
- `JURIDICO_DJEN_INTERVAL_MINUTES` — padrão 60, de 15 a 1440.

### 4. API (`apps/juridico-api/src/judicial-djen.controller.ts`)

Todas com Swagger, sob sessão:

- `GET /judicial/djen/lawyers`
- `POST /judicial/djen/lawyers/:userId/discover` (gestor; não grava)
- `POST /judicial/djen/lawyers/:userId/oabs` (gestor; `identityVerified: true`)
- `POST /judicial/djen/oabs/:id/revoke` (gestor)
- `POST /judicial/djen/lawyers/:userId/sweep` (gestor)
- `GET /judicial/djen/communications?userId=&pending=`
- `POST /judicial/djen/communications/:id/acknowledge` (gestor ou o próprio advogado)

Erros de domínio viram exceções HTTP do Nest no próprio controller;
`error.filter.ts` não foi alterado. Um único `DjenClient` por processo, para o
limitador de taxa ser compartilhado.

### 5. Painel

Nova tela **Intimações** (`apps/juridico-web/app/(authenticated)/intimations`):
vincular OAB (busca no DJEN → marcar registros → confirmar conferência), situação
da consulta por advogado, tribunais defasados e lista de comunicações com texto
sem HTML, link para o tribunal e ciência. Alertas ganhou o link **Ver
intimações**.

A lista tem duas abas com rótulo explícito — **Aguardando ciência (N)** e
**Todas as comunicações** — e uma frase explicando o que cada uma mostra. A
primeira versão usava uma caixa "Só novas sem ciência" marcada por padrão; na
validação com o escritório, a tela abriu vazia logo após o primeiro vínculo
(as 39 comunicações gravadas eram todas referência inicial) e pareceu falha.
Agora, quando não há novidade mas existem comunicações anteriores ao vínculo, a
tela aponta para **Todas as comunicações**, e a etiqueta "Referência inicial"
passou a se chamar **Anterior ao vínculo da OAB**.

## Verificações executadas

| Verificação                                                                 | Resultado                                                                                                                                                             |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun install`                                                               | 623 instalações conferidas, sem mudanças                                                                                                                              |
| `bun run check` no working tree local (lint, tipos, `test:juridico`, build) | 21/21 tarefas em cada etapa; `/intimations` no build do painel                                                                                                        |
| `bun run test:juridico` no working tree local                               | 100 testes aprovados, 0 falhas, em 15 arquivos; mais 5 da API jurídica                                                                                                |
| Commits verificados isoladamente (worktree limpo, variáveis e LF do CI)     | `bun install --frozen-lockfile` e `format:check` ok; lint 21/21; tipos 21/21; 92 testes + 5 da API, 0 falhas; build 21/21 com `NEXT_PUBLIC_JURIDICO_API_URL` definido |
| `bun run format:check` no working tree local                                | Falha em 2 arquivos fora deste trabalho (abaixo); no worktree limpo, passa                                                                                            |
| Migration no PostgreSQL jurídico real, aplicada duas vezes                  | Sem erro; contagens existentes iguais antes e depois                                                                                                                  |
| Ponta a ponta no PostgreSQL real, API DJEN falsa local                      | 15 verificações aprovadas; dados sintéticos restantes: 0                                                                                                              |
| API real subida na porta 3199 contra o banco real                           | `/health` 200; rotas DJEN 401/403 sem sessão; 7 rotas no Swagger; sem erro no log                                                                                     |
| Smoke contra a API real do DJEN (só leitura)                                | 151 comunicações/14 tribunais em 30 dias; 97 só TJMG; descoberta achou o número puro e a variante com sufixo `N`                                                      |

`format:check`: `apps/web/app/styles/common.css` falha por CRLF do
`core.autocrlf=true` (o conteúdo commitado passa); `apps/juridico-web/next-env.d.ts`
é regenerado localmente pelo `next dev`.

**Build do painel no CI (anterior a esta entrega):** sem `.env.juridico`, o
`next build` de `apps/juridico-web` falha ao pré-renderizar `/appointments` com
`NEXT_PUBLIC_JURIDICO_API_URL: Required`. Reproduzido também em `main`
(`4505fcf`), sem os commits desta branch. O `next.config.ts` só lê a variável
do `.env.juridico` e `.github/workflows/ci.yml` não a define. Com a variável
definida, o build desta branch passa (21/21).

Testes novos:

| Arquivo                                                  | Cobre                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/djen-collector/src/client.test.ts` (21)        | escopo nacional sem `siglaTribunal`, uma requisição por tribunal, homônimo de outra UF, UF inválida sem requisição, sufixo exato e união, paginação completa, varredura truncada, 429 com `Retry-After`, 5xx, abort, descoberta, normalização |
| `packages/judicial-store/src/djen.test.ts` (6)           | vínculo só no próprio escritório, OAB duplicada, referência sem alerta, alerta único e idempotente, identidade nova com referência própria, revogação durante a coleta, lease perdida, falha sem avançar cobertura, isolamento e ciência      |
| `apps/juridico-worker/src/djen-processor.test.ts` (5)    | validação de ambiente, data de Brasília, janelas sem buraco, recortes separados, falha sem gravação parcial e sem OAB no log                                                                                                                  |
| `apps/juridico-web/src/lib/djen-intimations.test.ts` (5) | texto sem HTML, pré-seleção só do número informado, situação da consulta, referência nunca como nova, abas com total de novas por advogado                                                                                                    |

O ponta a ponta usou o mesmo código que o worker liga (`DjenSweepProcessor`,
`JudicialDjenStore`, `DjenClient`) com escritório e usuários sintéticos e uma
API DJEN falsa local. Confirmou: OAB duplicada recusada, **duas conexões reais
disputando a varredura com só uma pegando** (o PGlite não testa isso),
referência sem alerta, novidade atribuída à identidade com sufixo, alerta único,
repetição sem duplicar, falha da API registrada sem avançar cobertura, ciência.

## O que NÃO foi testado

- **Varredura real com comunicações reais gravadas no banco.** Não gravei
  intimações reais: o inteiro teor traz nomes e CPF de partes (guardrails 9,
  dados reais antes da homologação). A API real foi exercida só em leitura.
- **Worker real subido com `JURIDICO_ENABLE_DJEN=true`.** O `.env.juridico` tem
  WhatsApp, TJMG e eproc habilitados e o `dev:juridico` do responsável estava em
  uso; um worker extra poderia enviar mensagem real ou navegar no tribunal. A
  ligação no `main.ts` foi coberta por tipos, pelos testes do processador e pelo
  ponta a ponta do mesmo processador.
- **As telas em navegador com sessão.** A rota `/intimations` compila no
  `next dev` em execução (HTTP 200) e no build, mas não tenho credenciais do
  painel.
- **`bun run dev:juridico` iniciado por mim.** A porta 3102 estava em uso pelo
  `dev:juridico` do responsável.
- Comunicação **cancelada** com dado real: os campos existem e são tratados, mas
  não apareceram em nenhuma amostra.

## Incidente durante o trabalho

O `dev:juridico` do responsável estava rodando em modo watch desde 10:48. Às
11:01:24 a gravação de `apps/juridico-api/src/app.module.ts` e do
`package.json` da API coincidiu com o reinício automático do `bun --watch`,
enquanto o lint/formatador ainda reescrevia o controller novo. A API ficou com o
processo vivo mas sem ouvir a porta 3101 **de 11:01:24 a 11:10:37**. O código
final sobe normalmente (validado na porta 3199); o serviço foi restabelecido
atualizando só a data de modificação de `apps/juridico-api/src/main.ts`, sem
alterar conteúdo, o que fez o watch recarregar. O worker também recarregou às
11:01:24 e seguiu no ar. Lição: não editar apps jurídicas com o `dev:juridico`
em execução sem avisar, ou validar a porta ao final.

## Dados

- Backup do banco jurídico antes da migration:
  `backups/pacec-juridico-20260916T140605Z.dump` (não versionado).
- Nenhum dado existente alterado: 12 processos, 18 vínculos, 4 usuários e 12
  notificações antes e depois.

## Operação

1. `bun install` e `bun run juridico:migrate` (exibe o banco de destino; faça
   backup antes).
2. Reinicie `bun run dev:juridico` — a API roda com `bun --watch`, que não
   recarrega `packages/*`.
3. No painel, em **Equipe** (antes em Intimações; entrega 008), clique em
   **Vincular OAB** para cada advogado, busque no DJEN e marque só os
   registros dele.
4. Para começar a consultar, defina `JURIDICO_ENABLE_DJEN=true` no
   `.env.juridico` e reinicie. A primeira consulta de cada OAB registra 30 dias
   como referência, sem alerta; a partir da seguinte, novidades geram alerta em
   **Alertas**.

## Reversão

Desligar: `JURIDICO_ENABLE_DJEN=false` e reiniciar; nada mais é consultado e a
tela continua mostrando o que já foi gravado. Reverter os commits remove tela,
rotas e processador. As tabelas da migration 009 são novas e isoladas; não há
remoção automática — apagá-las exige decisão registrada (guardrails 6.1).
