# Entrega 003 — separação restaurada e atendimento WhatsApp do Jurídico

Status: implementado e validado localmente em 15/09/2026, com o número de teste
do escritório de teste no aplicativo Meta `aplicativo jurídico de teste`. Sem publicação em
produção.

Branch: `fix/juridico-separacao-atendimento-whatsapp`. Commits `4d3d4a7`
(guardrails), `fb3116f` (separação) e `731997c` (menu e conversas).

## Contexto: o que estava errado

Sintoma relatado: mensagens enviadas ao número do Jurídico não geravam lead no
funil, cliente nem conversa no painel jurídico, e o WhatsApp não respondia.

Tentativas anteriores pioraram o quadro:

| Commit    | O que fez                                                                                                                                          | Consequência                                                                                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `23133f6` | Apontou o Jurídico para o banco do Contábil e passou a exigir o `DATABASE_URL` do `.env` contábil, para reaproveitar a conexão Meta já cadastrada. | O painel jurídico passou a mostrar dados contábeis e deixou de mostrar 11 processos, 12 vínculos e 25 leads do banco jurídico. Contraria a separação aceita. |
| —         | Propôs credenciais por escritório em variáveis de ambiente e criou, e depois removeu, um cadastro de "app Meta" dentro da aplicação.               | Fluxo paralelo à `WhatsAppInstance`; recusado pelo responsável.                                                                                              |
| `574e42c` | Scripts jurídicos carregavam `--env-file=../../.env` e `.env.juridico` juntos.                                                                     | Segredos contábeis vazavam para o runtime jurídico sempre que faltavam no `.env.juridico`.                                                                   |

Causas raiz, com evidência:

1. **Configuração externa, não código.** O callback do aplicativo Meta apontava
   para a rota contábil (`/webhooks/whatsapp/meta`), e o túnel ngrok estava
   desligado. Confirmado pelo `webhook_configuration` do Phone Number ID na
   Graph API. As mensagens nunca chegaram à API jurídica.
2. **Mesmo aplicativo nos dois produtos.** O número de teste estava cadastrado em
   `WhatsAppInstance` também no banco contábil, com o mesmo `META_APP_SECRET`,
   por isso a mensagem aparecia no painel contábil.
3. **Token errado.** O token gerado no Graph API Explorer era de usuário, de
   curta duração e de outra WABA. O worker gravava a entrega como `UNKNOWN` sem
   registrar o erro do provedor.
4. **Processo desatualizado.** Depois das correções, o texto antigo de ajuda
   continuou chegando porque a API na porta 3101 roda com `bun --watch`, que não
   recarrega mudanças em `packages/*`. Era preciso reiniciar `dev:juridico`.

## O que foi corrigido

### 1. Guardrails (`4d3d4a7`)

`guardrails.md` consolida as regras de todos os documentos e as decisões dos
incidentes. `AGENTS.md` e `CLAUDE.md` obrigam a leitura antes de qualquer
alteração.

### 2. Separação Contábil x Jurídico (`fb3116f`)

- **Somente `.env.juridico`:** `dev:juridico`, `juridico:db:status`,
  `juridico:db:deploy`, `juridico:migrate` e `juridico:bootstrap` carregam só
  esse arquivo. As apps jurídicas não carregam mais `../../.env`.
- **Bloqueio na inicialização:**
  `packages/judicial-store/src/check-environment.ts` roda antes dos scripts e
  imprime o banco de destino, sem credenciais. `configureJudicialDatabase`
  (`isolation.ts`) recusa iniciar com:
  - `JURIDICO_DATABASE_URL_REQUIRED`;
  - `DATABASE_URL_MUST_MATCH_JURIDICO_DATABASE_URL`;
  - `JURIDICO_MUST_NOT_SHARE_CONTABIL`, quando banco, banco de teste,
    `ENCRYPTION_KEY`, JWT ou `META_WEBHOOK_VERIFY_TOKEN` coincidem com o
    `.env` contábil.
- **Migrations Prisma no banco certo:** `juridico:db:status` e
  `juridico:db:deploy` usam o banco jurídico (`127.0.0.1:5544/pacec_juridico`).
- **Dados preservados:** o banco jurídico foi restaurado como alvo, com os dados
  intactos.

### 3. Configuração da integração Meta (operacional, fora do Git)

| Item                                                  | Situação                                                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Callback do aplicativo `aplicativo jurídico de teste` | `https://<túnel>/webhooks/juridico/meta`, com o túnel apontando para a porta 3101.                                                  |
| `.env.juridico`                                       | `ENCRYPTION_KEY` e `META_WEBHOOK_VERIFY_TOKEN` próprios, recém-gerados; `META_APP_SECRET` do aplicativo jurídico.                   |
| `.env` contábil                                       | `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` do aplicativo jurídico removidos.                                                   |
| `WhatsAppInstance` no banco contábil                  | Conexão do número de teste removida. O Contábil não tem mais vínculo com esse aplicativo.                                           |
| `WhatsAppInstance` no banco jurídico                  | Phone Number ID, WABA e token cadastrados em Configurações → Conectar WhatsApp.                                                     |
| Token de acesso                                       | Token de usuário do sistema (Business Settings), sem expiração, com acesso à WABA do número. Token do Graph API Explorer não serve. |

Backups feitos antes das alterações, em `backups/` (não versionado):
`pacec-juridico-20260915T180427Z.dump`, `pacec-juridico-20260915T191620Z.dump`,
`pacec-contabil-20260915T183758Z.dump` e cópias dos arquivos de ambiente.

### 4. Atendimento pelo WhatsApp e painel (`731997c`)

- **Menu com botões.** Mensagem que não é comando recebe "Olá! Você está
  falando com <escritório>. Como podemos ajudar?" e os botões **Consultar
  processo** (mesmo fluxo de `CONSULTAR`) e **Falar com a equipe**. Em texto, o
  cliente pode responder `1`, `2` ou o título do botão. Os botões usam
  `sendChoice` do contrato `WhatsAppProvider`. Fora da janela de 24 horas
  continua valendo o template aprovado.
- **Falar com a equipe.** A conversa fica `WAITING_HUMAN` com
  `humanRequestReason=JUDICIAL_TEAM_REQUESTED`, e os usuários ativos recebem uma
  notificação. Durante 24 horas não há nova notificação nem menu repetido.
- **Lead e conversa.** O primeiro contato cria o contato, o lead `NEW` na
  primeira etapa do funil e a conversa. A conversa agora recebe o
  `whatsappInstanceId`, o que permite responder pelo painel.
- **Respostas do bot na conversa.** Cada resposta automática (menu,
  confirmação, resumo) vira `Message` `OUTBOUND`, do tipo `TEXT` ou
  `INTERACTIVE`, com as opções em `rawPayload`. Os status da Meta atualizam
  essa mensagem para entregue, lida ou falha.
- **Erros visíveis.**
  - O envio recusado grava o código do provedor (ex.: `META_190`) em
    `judicial.deliveries.failure_code` e registra
    `judicial.delivery.failed`. Continua `UNKNOWN`, sem reenvio automático.
  - O webhook Meta registra Phone Number ID sem conexão ativa, assinatura
    inválida e falha de processamento.
  - O worker registra `JUDICIAL_DELIVERY_INSTANCE_FAILED`.
- **Migration `008_delivery_interactive.sql`.** Coluna `interactive jsonb` em
  `judicial.deliveries`, aditiva. Já aplicada ao banco jurídico local.

## Critérios de aceite

| ID  | Critério                                                                     | Evidência automatizada                                                     |
| --- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| S01 | Jurídico recusa o banco contábil e o banco de teste                          | `isolation.test.ts` — refuses the contábil and test databases              |
| S02 | Jurídico recusa segredos contábeis e o `.env` contábil carregado junto       | `isolation.test.ts` — refuses contábil secrets / loading the contábil .env |
| S03 | Scripts jurídicos carregam somente `.env.juridico` e validam antes de rodar  | `isolation.test.ts` — juridico scripts load only .env.juridico             |
| S04 | Descrição do banco de destino não expõe credenciais                          | `isolation.test.ts` — target description never exposes credentials         |
| M01 | Saudação recebe o menu; pedido da equipe notifica uma vez e silencia o menu  | `store.test.ts` — greeting gets the office menu                            |
| M02 | Botão "Consultar processo" inicia a mesma consulta autorizada de `CONSULTAR` | `store.test.ts` e `messaging.test.ts`                                      |
| M03 | Botão da Meta chega ao store com o ID estável                                | `webhook.test.ts` — menu button replies reach the store                    |
| M04 | Menu enviado como botões dentro da janela de 24 horas                        | `webhook.test.ts` — the office menu is sent as reply buttons               |
| M05 | Respostas do bot aparecem na conversa e seguem os status da Meta             | `store.test.ts` — bot replies are recorded in the panel conversation       |
| M06 | Recusa do provedor fica `UNKNOWN` com o código do provedor e sem reenvio     | `store.test.ts` — provider rejection stays UNKNOWN                         |
| M07 | `SAIR` prevalece sobre o botão                                               | `messaging.test.ts` — menu                                                 |
| Q01 | Lint, tipagem e build                                                        | `bun run check`                                                            |

Resultados: `bun run test:juridico` com 47 testes aprovados (44 de pacotes e
worker, 3 da API) e `bun run check` com 20/20 tarefas.

Validação ponta a ponta contra a API em execução e o banco jurídico real, com
payload Meta assinado, instância e telefone fictícios e token falso (nenhuma
mensagem real enviada):

- webhook "Olá" → `200`;
- worker processou a resposta → `UNKNOWN` com `META_190`, esperado com token
  falso;
- `GET /conversations` → conversa no topo da lista;
- `GET /conversations/:id` → mensagem recebida "Olá" e menu `OUTBOUND
INTERACTIVE`;
- `GET /leads` → lead `NEW` na etapa "Novo".

Os dados sintéticos foram removidos, e a remoção foi confirmada.

Com o número real, o responsável validou o recebimento (lead e conversa no
painel jurídico) e a resposta no WhatsApp com o texto de ajuda anterior. **Não
testado ainda com o número real:** menu com botões, pedido da equipe e respostas
do bot na conversa. Isso depende de reiniciar `bun run dev:juridico`.

## Operação

- **Reiniciar após alterar pacotes.** Depois de alterar `packages/*`, pare e
  rode de novo `bun run dev:juridico`. Confira pela hora de início do processo
  na porta 3101 que ele roda o código novo (guardrails, seção 9).
- **Migrations.** Aplique com `bun run juridico:migrate` e
  `bun run juridico:db:deploy`, sempre após backup. Nunca `bun run db:deploy`.
- **"Mensagem não chega".** Siga a ordem da seção 5.2 do guardrails: túnel,
  callback, conexão, `judicial.inbound`, logs.
- **Falhas de envio.** Consulte `judicial.deliveries.failure_code` e o log
  `judicial.delivery.failed`. `META_190` indica token inválido ou expirado.
  `META_131047` indica mensagem fora da janela de 24 horas.

## Limitações conhecidas

- Respostas do bot enviadas antes desta entrega não foram gravadas
  retroativamente na conversa.
- O botão "reenviar" do painel não se aplica às respostas do bot, que não têm
  registro na outbox contábil. A rota responde 404 e não envia nada.
- Fora da janela de 24 horas, as respostas exigem template `UTILITY` aprovado na
  conexão do escritório. Nenhum template está cadastrado ainda.
- O container `pacec-juridico-db` segue fora do `docker-compose.yml`
  (guardrails, seção 12).

## Reversão

- **Código.** Reverta `731997c` para voltar ao texto de ajuda sem botões. A
  coluna `interactive` é aditiva e pode permanecer.
- **Separação.** Não reverta `fb3116f`: isso reintroduz o compartilhamento
  proibido pela seção 3.1 do guardrails.
- **Integração.** Para desativar, configure `JURIDICO_ENABLE_WHATSAPP=false`,
  reinicie API e worker e remova o callback no aplicativo Meta.

## Reproduzir verificações

```powershell
bun run test:juridico
bun run check
bun run juridico:db:status
```
