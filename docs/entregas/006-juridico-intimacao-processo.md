# Entrega 006 — intimação ligada ao processo e aviso revisado ao cliente

Status: implementado e validado localmente em 16/09/2026 (testes em PGlite e
fluxo em PostgreSQL real num banco descartável). Nenhuma mensagem real
enviada, nenhum dado real alterado. Sem publicação em produção. Depende da
entrega 005 e só age com `JURIDICO_ENABLE_DJEN=true`.

Branch: `feat/juridico-intimacao-processo`, a partir de
`feat/juridico-djen-intimacoes` (`87e31da`).

## Pedido

O escritório já cadastra processo, cliente e telefone autorizado, consulta
PJe/eproc e recebe as intimações do DJEN por OAB. O responsável pediu que o
sistema cruze as duas coisas e alerte o advogado no próprio painel:

> Nova intimação relacionada ao processo de Maria Silva.
> Processo: <NUMERO_CNJ_AUTORIZADO_PARA_TESTE>
> Movimento: Publicação de intimação
> Ação: revisar e decidir se deseja comunicar o cliente.

Na mesma tela, um resumo para o cliente que o advogado revisa antes de
enviar. O cliente recebe primeiro um aviso por template e só recebe o resumo
depois de responder.

## Decisões do responsável

| Pergunta                  | Decisão                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| Análise da intimação      | (A) o advogado define a ação; (B) classificação pelo tipo informado pelo tribunal. Sem LLM, sem prazo |
| Quem recebe o alerta      | O dono da OAB e o advogado responsável pelo processo, se diferentes                                   |
| Consulta ao tribunal      | Disparada pela intimação; varredura periódica de todos os processos fica para entrega seguinte        |
| `judicial.deliveries`     | Autorizada a migration aditiva (`inbound_id` opcional, origem, aprovador, resumo guardado)            |
| Consulta ao template Meta | Autorizada (somente leitura). **Não executada**: bloqueada pelo controle de permissões do agente      |
| Falhas                    | Precisam ficar claras em log e cobertas por teste                                                     |

## Desenho

**Sem tela nova, sem fluxo paralelo** (guardrails 3.6). Cada tela tem um papel:

| Tela           | Papel                                                                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Alertas**    | Só avisa. Intimação de processo cadastrado gera `JUDICIAL_CASE_INTIMATION` (link "Ver processo", que já existia). O alerta geral "N novas comunicações no DJEN" passa a contar só as demais. |
| **Intimações** | Registro completo por advogado. Ganha o cliente/processo ligado; nas ligadas, "Dar ciência" vira **Revisar no processo**.                                                                    |
| **Processo**   | Único lugar de decisão: seção **Intimações do DJEN** com a publicação, a consulta disparada, o rascunho e **Aprovar e enviar aviso** / **Não comunicar**. As duas registram a ciência.       |

A intimação pendente de um processo é derivada das tabelas existentes
(`djen_communications` ligada ao processo, não referência, sem ciência). Não
há tabela de alerta nova; `case_alerts` (alertas manuais) não mudou.

### Cruzamento

- Na mesma transação que grava as comunicações novas da varredura
  (`JudicialDjenStore.completeSweep` → `linkCommunicationsToCases`).
- Compara só os dígitos do número CNJ (20), dentro do mesmo escritório.
  Referência (primeira varredura da OAB) nunca é cruzada.
- Enfileira a consulta ao tribunal com o vínculo aprovado mais antigo e chave
  idempotente `djen:<id DJEN>:<processo>`. Só enfileira; a navegação acontece
  no worker, sem transação aberta. Sem vínculo ativo: `NO_ACTIVE_GRANT`, o
  alerta sai assim mesmo.
- A mesma publicação recebida por dois advogados do escritório gera uma
  consulta e um alerta por pessoa; o responsável não é avisado duas vezes.

### Risco de dado de outro advogado

- O cruzamento pelo número CNJ só deixa passar processo do próprio escritório.
- Comunicação cuja OAB não consta na lista de advogados (`matched_oab` nulo)
  gera alerta com "Conferir destinatário." e o aviso ao cliente exige
  `recipientConfirmed: true` (caixa de conferência na tela).
- O rascunho usa só cabeçalho da publicação (tipo, data, tribunal, unidade,
  número). **Nunca o inteiro teor**, que traz nomes e CPF das partes.

### Aviso ao cliente (janela de 24 horas)

1. Advogado aprova: grava `judicial.deliveries` com `kind='CASE_UPDATE_NOTICE'`,
   `inbound_id` nulo, aprovador, contato do vínculo e o **resumo guardado**.
   Registra a ciência de todos que receberam a publicação.
2. Worker envia só o aviso de uma linha: "Há uma atualização no seu processo
   N. Responda VER para receber o resumo do escritório. Envie SAIR para não
   receber mensagens." A janela conta da **última mensagem do cliente**; sem
   mensagem, fora da janela → template configurado na conexão (o aviso vai
   como variável). Dentro da janela, texto com botão "Ver atualização".
3. Cliente responde `VER` (ou o botão, ou `1`): o webhook libera **um** resumo
   por resposta como `kind='CASE_UPDATE_SUMMARY'`, com o vínculo daquele
   processo. Vínculo e opt-out são conferidos de novo imediatamente antes do
   envio. Aviso incerto (`UNKNOWN`) também libera: se o cliente respondeu, ele
   chegou. Avisos com mais de 30 dias não liberam resumo.
4. `SAIR` cancela avisos pendentes, inclusive no número com/sem nono dígito.
5. Um aviso vivo por intimação e contato (índice único). Novo aviso só depois
   de `FAILED`, `BLOCKED` ou `CANCELED`; `UNKNOWN` nunca é repetido.
   Aviso `BLOCKED` também pode ser reenviado depois de cadastrar o template,
   aprovando um aviso novo na própria intimação (a seção Processos → Respostas
   pelo WhatsApp saiu na entrega 010), enquanto não houver outro aviso
   vivo para a mesma intimação (entrega 007).

**Pendente de conferência:** o template configurado precisa aceitar o aviso
como variável única do corpo. Se não aceitar, a entrega fica `BLOCKED` e todos
os usuários recebem o alerta "Resposta jurídica exige template Meta aprovado"
(comportamento existente). Para conferir os templates da WABA (só leitura),
peça ao agente o script usado na tentativa ou consulte o Gerenciador do
WhatsApp.

## O que mudou

| Onde                                                                                 | Mudança                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/judicial-store/migrations/010_case_intimation_notices.sql`                 | `inbound_id` opcional; `kind`, `case_id`, `communication_id`, `approved_by`, `summary`, `summary_released_at`; FKs compostas; `CHECK` por tipo; índice único do aviso vivo; índice por dígitos do CNJ. Aditiva e idempotente |
| `packages/judicial/src/case-update.ts`                                               | Classificação (B), título, ação, rascunho, aviso, botão; `VER` no parser                                                                                                                                                     |
| `packages/judicial-store/src/case-updates.ts` (`@pacec/judicial-store/case-updates`) | Cruzamento, leitura por processo, `dismiss`, `approveNotice`                                                                                                                                                                 |
| `packages/judicial-store/src/djen.ts`                                                | Chama o cruzamento; alerta geral só do que não tem processo; `links` no retorno; `listCommunications` traz processo/cliente                                                                                                  |
| `packages/judicial-store/src/messaging.ts`                                           | `VER` libera o resumo; aviso usa a última mensagem para a janela; `SAIR` cancela pelas variantes do número; `kind` no log de falha                                                                                           |
| `apps/juridico-worker`                                                               | Log por intimação ligada; falha de consulta com `origin`, `caseId`, `attempt`                                                                                                                                                |
| `apps/juridico-api/src/judicial-case-intimations.controller.ts`                      | `GET /judicial/cases/:id/intimations`, `POST .../:djenId/dismiss`, `POST .../:djenId/notice` (Swagger)                                                                                                                       |
| `apps/juridico-web`                                                                  | Seção no processo; coluna e botão em Intimações                                                                                                                                                                              |

### Permissões

`VIEWER` não decide. `OWNER`/`ADMIN`/`MANAGER` decidem em qualquer processo.
Os demais só na intimação recebida pela própria OAB ou em processo do qual são
responsáveis (`CASE_INTIMATION_FORBIDDEN`). O aviso exige WhatsApp ligado
(`JURIDICO_ENABLE_WHATSAPP=true`) e conexão ativa do escritório.

## Logs

Sem telefone, CPF, texto de intimação ou resumo; só ids e códigos.

| Evento                                                  | Quando                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| `judicial.case_intimation.linked` (info)                | Intimação ligada a processo; traz `query` e `notified`                |
| `judicial.case_intimation.query_not_requested` (warn)   | Processo sem contato autorizado: alertado, sem consulta               |
| `judicial.query.failed`                                 | Agora com `origin` (`DJEN`, `WHATSAPP`, `PANEL`), `caseId`, `attempt` |
| `judicial.delivery.failed`                              | Agora com `kind` (aviso, resumo ou resposta)                          |
| `judicial.case_intimation.{list,dismiss,notice}_failed` | Erro inesperado na API, com código                                    |

Trilha em `judicial.audit`: `CASE_INTIMATION_LINKED`,
`CASE_INTIMATION_DISMISSED`, `CASE_UPDATE_NOTICE_APPROVED`, além das já
existentes de envio.

## Verificações executadas

| Verificação                                                                    | Resultado                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run check` (worktree limpo com as alterações locais do responsável)       | lint 21/21, tipos 21/21, `test:juridico` 117 testes + 5 da API, 0 falhas                                                                                                                                                                                              |
| Build                                                                          | 21/21 com `NEXT_PUBLIC_JURIDICO_API_URL` e `NEXT_PUBLIC_API_URL` definidos (o worktree não tem `.env`)                                                                                                                                                                |
| Prettier nos arquivos alterados (LF)                                           | Sem apontamento. `format:check` do repositório falha por CRLF do `core.autocrlf=true` (já registrado na entrega 005)                                                                                                                                                  |
| PostgreSQL real, banco descartável `pacec_juridico_e2e` no `pacec-juridico-db` | 10 verificações: migrations 001..010 duas vezes; cruzamento e consulta; índice; rascunho sem inteiro teor; **duas conexões aprovando o mesmo aviso, só uma grava**; aviso fora da janela; VER pelo número sem nono dígito; `CHECK` de `kind`. Banco removido ao final |

Testes novos ou ampliados:

| Arquivo                                                  | Cobre                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/judicial/src/case-update.test.ts` (5)          | classificação, título, rascunho sem prazo, aviso em uma linha, `VER`/botão/`1`, `SAIR` prevalece                                                                                                                                                                                                                                                                      |
| `packages/judicial-store/src/case-updates.test.ts` (7)   | alerta para dono da OAB e responsável; consulta enfileirada; alerta geral só do resto; outro escritório intocado; repetição sem duplicar; dois advogados; permissão; vínculo de outro processo; referência; aviso único; ciência; auditoria; aviso sem conteúdo; VER de número estranho; resumo uma vez; OAB fora da lista; janela; opt-out; revogação; não comunicar |
| `apps/juridico-worker/src/djen-processor.test.ts`        | logs de intimação ligada e sem vínculo, sem OAB                                                                                                                                                                                                                                                                                                                       |
| `apps/juridico-worker/src/processor.test.ts`             | falha de consulta disparada por intimação no log com origem                                                                                                                                                                                                                                                                                                           |
| `apps/juridico-web/src/lib/case-intimations.test.ts` (3) | falha nunca vira "sem novidades"; estados do aviso; `UNKNOWN` não repete                                                                                                                                                                                                                                                                                              |
| `apps/juridico-api/src/http.test.ts`                     | rota nova registrada e protegida por sessão                                                                                                                                                                                                                                                                                                                           |

## O que NÃO foi testado

- **Envio real** de aviso, template ou resumo. Nenhuma mensagem foi enviada.
- **Template Meta cadastrado**: a leitura autorizada foi bloqueada pelo
  controle de permissões do agente.
- **Telas no navegador com sessão**: compilam no build; sem credenciais do
  painel.
- **API e worker novos em execução** contra o banco jurídico real: o
  `dev:juridico` do responsável estava em uso.
- Consulta ao tribunal disparada pela intimação **navegando de verdade**: só a
  fila foi verificada.

## Operação

1. Backup do banco jurídico e `bun run juridico:migrate` (aplica a 010).
2. Reinicie `bun run dev:juridico` (a API não recarrega `packages/*`).
3. Confirme em Configurações que a conexão WhatsApp tem template aprovado que
   aceite o aviso como variável.
4. Com `JURIDICO_ENABLE_DJEN=true`, a próxima varredura já cruza as novidades.

## Como ensaiar quando quiser

Sem publicação nova, o fluxo não dispara sozinho. Para conferir o
funcionamento (inclusive depois de qualquer alteração), existe
`bun run juridico:ensaio`, que grava uma publicação **sintética** e roda o
mesmo cruzamento da varredura
(`packages/judicial-store/src/ensaio-intimacao.ts`):

```powershell
bun run juridico:ensaio estado        # o que existe de ensaio agora
bun run juridico:ensaio preparar      # publicação sintética num processo real
bun run juridico:ensaio whatsapp --telefone +5531999999999
bun run juridico:ensaio limpar        # remove e confere que não sobrou nada
```

- `preparar` escolhe um processo do escritório com cliente autorizado (ou o
  indicado em `--processo <CNJ>`), gera o alerta, o cartão na tela do processo
  e **enfileira uma consulta verdadeira** desse processo. Nada é enviado a
  ninguém. `--sem-oab` grava a publicação sem a OAB na lista de advogados, para
  exercitar o aviso "Conferir destinatário" e a caixa de conferência.
- `whatsapp` cria o processo de ensaio `9999999-99.2026.8.13.9999` com o
  telefone informado como cliente autorizado; a consulta desse processo nasce
  cancelada, porque o número é fictício e não deve ser procurado no tribunal.
  O envio só acontece quando alguém aprova o aviso no painel. Número em
  opt-out é recusado; `--reativar-optout` reativa por decisão explícita de quem
  executa.
- `limpar` apaga publicações sintéticas (`djen_id ≥ 9.000.000.000.000`),
  alertas gerados por elas, entregas, o processo de ensaio e o contato criado
  pelo ensaio, e imprime o que sobrou. **A consulta concluída de um processo
  real e o snapshot dela são coleta verdadeira e permanecem**; contato que já
  existia antes do ensaio é mantido.

O script recusa `NODE_ENV=production` e exibe o banco de destino antes de
gravar.

Para **gravar vídeo** desse mesmo fluxo, com processo e textos apresentáveis
em vez das etiquetas "ENSAIO", use `bun run juridico:ensaio-conteudo`
([entrega 013](013-juridico-ensaio-conteudo.md)). Ele usa a mesma mecânica e
as mesmas proteções, em outra faixa de `djen_id`.

## Reversão

Reverter os commits remove tela, rotas e cruzamento; o alerta geral volta a
contar tudo. As colunas da 010 são aditivas: código antigo grava `kind`
padrão `REPLY` com `inbound_id`, que o `CHECK` aceita. Remover colunas exige
decisão registrada (guardrails 6.1).
