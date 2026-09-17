# Entrega 010 — cliente sem WhatsApp e tela do processo mais limpa

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`002-juridico-whatsapp.md`](002-juridico-whatsapp.md),
> [`006-juridico-intimacao-processo.md`](006-juridico-intimacao-processo.md),
> [`007-juridico-reprocessamento-painel.md`](007-juridico-reprocessamento-painel.md).

Status: implementado e verificado por teste, em PostgreSQL real (banco
descartável) e na subida real da API e do painel. **Aguarda a validação do
responsável no painel** antes do merge em `main`. Nenhuma mensagem enviada.

Produto afetado: **Jurídico**. Branch `feat/juridico-cliente-sem-whatsapp`, a
partir de `main` (`65e95d1`). A entrega 009 (remover Acompanhamentos) foi
feita em paralelo por outra sessão, em outra branch, sem arquivo de código em
comum.

## Pedido

1. Cadastrar cliente **sem WhatsApp**, só para consulta, vinculado ao processo
   por CPF ou RG. O cadastro do processo não pode mais ser barrado pela falta
   do número. Uma marcação explícita no cadastro libera o campo do documento e
   deixa claro que sem número nada chega ao cliente pela automação. Se o
   cliente passar a ter WhatsApp, o número é cadastrado dentro do processo.
2. Em **Contatos autorizados**, mostrar só os contatos em vigor. Revogados
   ficam no banco, para histórico e auditoria.
3. Em **Consultas**, mostrar só a consulta em andamento e a que falhou (para
   consultar de novo). Concluídas não se acumulam na tela.
4. Na intimação do processo, separar a estrutura da intimação do resumo para o
   cliente, com o resumo abaixo.
5. Tirar **Respostas pelo WhatsApp** da tela Processos. Erro de entrega vira
   alerta em **Alertas**, com acesso direto ao processo para o contato manual.

## Desenho

### Cliente sem WhatsApp

O vínculo continua sendo `judicial.grants`: não existe tabela nem tela
paralela (guardrails 3.6). A migration `011_client_without_whatsapp.sql`,
aditiva e idempotente:

- torna `contact_id` e `verified_phone` opcionais;
- acrescenta `client_name`, `client_document_type` (`CPF`/`RG`) e
  `client_document`;
- `grants_channel_check`: ou há contato **e** telefone verificado, ou não há
  nenhum dos dois e há nome **e** documento;
- `grants_client_check`: CPF com 11 dígitos; RG com 4 a 14 letras e dígitos;
- `grant_active_document`: um vínculo ativo por documento no processo.

**Por que não no `Contact`:** o `Contact` é do schema Prisma, o mesmo aplicado
ao banco contábil, e exige telefone único por escritório (guardrails 3.1).
Mudar isso afetaria o Contábil.

**Por que é seguro:** todo caminho de envio (webhook `CONSULTAR`/`VER`, aviso
de intimação, resumo, despacho da fila) faz `JOIN "Contact"` pelo telefone
verificado. Vínculo sem contato não entra em nenhum deles. Os testes cobrem:
aviso ao cliente sem WhatsApp é recusado (`JUDICIAL_ACCESS_DENIED`) e nenhuma
entrega é criada.

**Consulta:** pedido, reivindicação pelo worker, conclusão e reprocessamento
aceitam o vínculo sem contato. Com contato, a regra antiga continua: telefone
igual ao verificado e sem opt-out. Intimação do DJEN de processo com cliente
sem WhatsApp também enfileira a consulta ao tribunal.

**Documento:** CPF é guardado só com dígitos, com dígitos verificadores
conferidos. RG fica sem pontuação e em maiúsculas. O documento identifica o
cliente no escritório e **nunca** concede acesso a quem escreve pelo WhatsApp
(guardrails 3.4). O documento não aparece em log.

**Número depois:** **Cadastrar WhatsApp** no contato usa a troca de número que
já existia (`POST /judicial/grants/:id/replace`): revoga o vínculo por
documento e aprova o novo com o contato, levando o mesmo CPF/RG. A auditoria
registra `GRANT_REVOKED` e `GRANT_APPROVED`.

### API

| Rota                                | Mudança                                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /judicial/cases`              | Aceita `client` (`name`, `documentType`, `document`) no lugar de `contactId`, com `identityVerified: true` e `withoutWhatsAppAcknowledged: true` |
| `POST /judicial/cases/:id/grants`   | Mesma alternativa, para autorizar cliente sem WhatsApp num processo existente                                                                    |
| `GET /judicial/cases/:id/grants`    | Só vínculos em vigor, com `name`, telefone ou documento                                                                                          |
| `POST /judicial/grants/:id/replace` | Sem mudança de contrato; agora também cadastra o WhatsApp de quem não tinha e preserva o documento                                               |
| Erros                               | CPF/RG inválido → 400 "CPF inválido. Confira o número digitado."; documento repetido no processo → 409; processo inexistente → 404               |

Sem `withoutWhatsAppAcknowledged: true` o cadastro é recusado: a ciência de
quem cadastra fica registrada no próprio pedido.

### Alertas de entrega

`JudicialMessagingStore.alertUndelivered`, chamado quando o despacho termina
em `BLOCKED`/`UNKNOWN` e quando o status da Meta chega como `FAILED` (uma vez
por entrega):

| Situação                                  | Alerta                                                                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `FAILED` ou `UNKNOWN` com processo ligado | `JUDICIAL_DELIVERY_NOT_DELIVERED`, com **Ver processo**, para quem aprovou o aviso e o responsável; sem eles, a equipe |
| `BLOCKED` (falta template)                | O alerta de template de antes, para todos, agora com **Ver processo** quando há processo                               |
| Sem processo (resposta de menu)           | Só o de template, como antes                                                                                           |

O título traz o número do processo, nunca telefone ou conteúdo. O processo sai
de `deliveries.case_id` (aviso e resumo) ou do vínculo (resposta a
`CONSULTAR`).

### Painel

| Tela                 | Mudança                                                                                                                                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Processos → cadastro | Caixa **O cliente não possui WhatsApp**: troca o campo de WhatsApp por documento (CPF/RG) e mostra o aviso de que nada é enviado ao cliente                                                                                                                                   |
| Processos → lista    | Sem **Respostas pelo WhatsApp**                                                                                                                                                                                                                                               |
| Processo → Contatos  | Só vínculos em vigor. Selo **Sem WhatsApp · só consulta**, documento na linha, **Cadastrar WhatsApp** no lugar de **Trocar número**. Autorizar outro contato também tem a opção sem WhatsApp                                                                                  |
| Processo → Consultas | Só em andamento e a falha mais recente ainda não superada por uma concluída, com **Tentar novamente**; "Última coleta concluída em …" acima das movimentações                                                                                                                 |
| Processo → Intimação | Cartão em dois blocos: **1. Intimação recebida** (dados, consulta ao tribunal, movimentações novas, inteiro teor) e, separado por linha, **2. Comunicação ao cliente** (situação, resumo, aprovar ou não comunicar)                                                           |
| Processo → Intimação | Contato sem WhatsApp fica fora da lista de quem recebe; sem nenhum com WhatsApp, o aviso orienta repassar por outro canal e registrar em **Não comunicar**. Aviso com envio incerto tem **Reenviar aviso** com segundo clique (o que antes ficava em Respostas pelo WhatsApp) |

A rota `GET /judicial/deliveries` e o reenvio `POST /judicial/deliveries/:id/retry`
continuam na API.

## Regras preservadas

- CPF/RG e número CNJ não dão acesso pelo WhatsApp (guardrails 3.4).
- Revalidação da concessão na solicitação, na execução e antes do envio.
- `UNKNOWN` só é reenviado com confirmação explícita e fica em
  `WHATSAPP_REQUEUED`.
- Revogação nunca apaga: `revoked_at` e auditoria continuam no banco.
- Importação por CSV continua exigindo WhatsApp (sem mudança).

## Verificações executadas

| Verificação                                                       | Resultado                                                                                                                                                                      |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun install --frozen-lockfile` no worktree                       | 1166 pacotes, sem alteração do lockfile                                                                                                                                        |
| `bun run lint`                                                    | 21/21                                                                                                                                                                          |
| `bun run typecheck`                                               | 21/21                                                                                                                                                                          |
| `bun run test:juridico`                                           | 132 testes + 7 da API, 0 falhas                                                                                                                                                |
| `bun run build`                                                   | 21/21, com `NEXT_PUBLIC_JURIDICO_API_URL` e `NEXT_PUBLIC_API_URL` definidos (o worktree não tem `.env`)                                                                        |
| `juridico:concorrencia` (banco descartável `pacec_juridico_conc`) | 20 verificações (eram 18): migration 011 reaplicada, mesmo documento aprovado por 3 conexões gera 1 vínculo, consulta dele reivindicada por 1 worker. Banco apagado ao final   |
| Migration no banco jurídico local                                 | `localhost:5544/pacec_juridico`, após backup. Contagens iguais antes e depois: 12 processos, 18 vínculos (13 ativos), 38 consultas, 31 entregas                                |
| Subida real (API e painel do worktree, `.env.juridico`)           | API `health` 200 e "Nest application successfully started"; rotas de processo e vínculo 401 sem sessão; `/processes`, `/processes/:id` e `/notifications` 200, sem erro no log |
| Leitura no banco real, só contagens                               | Lista de processos e vínculos: 12 processos com cliente, 13 vínculos em vigor na tela (igual ao banco), intimações listadas sem erro                                           |

Testes novos:

| Arquivo                                            | Cobre                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/judicial/src/client-document.test.ts`    | CPF com dígitos verificadores, repetidos e curtos recusados; RG normalizado, sem dígito ou longo recusado                                                                                                                                                                                                                                         |
| `packages/judicial-store/src/store.test.ts` (2)    | processo com cliente sem WhatsApp; documento repetido; outro escritório; `CHECK` do banco; consulta pedida, reivindicada, falhada, reprocessada e concluída; nenhuma entrega; cadastrar WhatsApp leva o CPF; revogado some da tela e fica na auditoria. Status `FAILED` gera um alerta com link para o processo, para o responsável, sem telefone |
| `packages/judicial-store/src/case-updates.test.ts` | intimação de processo com cliente sem WhatsApp enfileira consulta e usa o nome no alerta; aviso recusado e nenhuma entrega                                                                                                                                                                                                                        |
| `apps/juridico-api/src/judicial-client.test.ts`    | documento normalizado; ciência e verificação obrigatórias; telefone não entra por este caminho; mensagem própria para CPF inválido                                                                                                                                                                                                                |
| `apps/juridico-web/src/lib/case-contacts.test.ts`  | quem tem WhatsApp; CPF com máscara; consultas visíveis (concluída/cancelada somem, falha fica até ser superada, em andamento aparece)                                                                                                                                                                                                             |

## O que NÃO foi testado

- **Telas no navegador com sessão**: não há credenciais do painel para o
  agente. As páginas compilam e respondem 200; o fluxo de clique precisa da
  validação do responsável (cadastro sem WhatsApp, Cadastrar WhatsApp, revogar,
  consultas, intimação em dois blocos, tema escuro).
- **Worker em execução** com a mudança: não foi iniciado para não consultar o
  tribunal nem despachar envios reais. A reivindicação da consulta foi
  verificada em PGlite e em PostgreSQL real (banco descartável).
- **Alerta a partir de status real da Meta**: coberto com status sintético.
- Nenhum dado real foi criado: nenhum processo sem WhatsApp existe ainda no
  banco jurídico.

## Operação

1. A migration 011 **já foi aplicada** no banco jurídico local, após backup
   em `backups/pacec-juridico-20260917T030412Z.dump` (não versionado). Em outro
   ambiente: backup e `bun run juridico:migrate`.
2. Reinicie `bun run dev:juridico`: a API não recarrega `packages/*`.

## Reversão

Reverter os commits volta as telas e as rotas. A migration é aditiva: código
antigo continua gravando vínculos com contato e telefone, que passam nas
restrições novas. Se houver vínculo sem WhatsApp cadastrado, o código antigo o
esconde da lista (JOIN com `Contact`) e não consegue consultá-lo; revogue-o
antes de reverter. Remover colunas exige decisão registrada (guardrails 6.1).
