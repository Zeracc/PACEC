# Homologação do PACEC Jurídico

> `docs/pilot-homologation.md` é o roteiro do **Contábil** (abertura de
> empresa, `ALLOW_PILOT_CONFIGURATION`, projeto Compose `pacec-pilot`). Este é
> o do Jurídico. A sequência executável de Docker, migração, backup e túnel
> está no [runbook operacional](operations-runbook.md).

Enquanto este roteiro não estiver concluído e assinado, valem as travas do
guardrails 9: **não use dados reais de clientes**, `NODE_ENV=production`
continua bloqueado e nenhum envio real acontece sem autorização por escrito.

## Antes de começar

| Item                                                                                   | Como confirmar                                                              |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Banco do Jurídico exclusivo da homologação, com backup verificado                      | `scripts/backup-juridico-postgres.ps1` termina com "Verified"               |
| Migrations aplicadas                                                                   | `bun run juridico:db:status` diz "up to date"                               |
| `dev:juridico` (ou a pilha do Compose) rodando o código atual                          | hora de início do processo na porta 3101 posterior ao último `bun install`  |
| Conexão do escritório cadastrada e ativa                                               | Configurações → Conectar WhatsApp mostra a conexão                          |
| Túnel ativo apontando para a porta do Jurídico                                         | guardrails 5.2, item 1                                                      |
| Callback do aplicativo Meta apontando para a rota do Jurídico                          | guardrails 2.3 e 5.2, item 2                                                |
| Catálogo com pelo menos um serviço ativo e horário de atendimento configurado          | tela Catálogo → "Prévia do WhatsApp" mostra o menu                          |
| Pelo menos um processo cadastrado e uma OAB na Equipe                                  | telas Processos e Equipe → Advogados                                        |
| PaddleOCR no ar (captcha do eproc)                                                     | `curl -s -o /dev/null -w "%{http_code}" http://localhost:8088/health` → 200 |
| Participante de teste que **consentiu** receber mensagens, com número próprio de teste | combinado por escrito com a pessoa                                          |

Uma pessoa faz o papel de cliente pelo WhatsApp e outra opera o painel. Os dois
papéis podem ser da mesma pessoa, em dois aparelhos.

## Como registrar a evidência

Em cada cenário, anote **data, quem executou, o resultado e onde ele aparece**.
Evidência boa é a linha do banco, o log ou a tela — não a lembrança:

- entrada do cliente: `SELECT created_at, phone FROM judicial.inbound ORDER BY created_at DESC LIMIT 5;`
- envio: `SELECT kind, status, failure_code, created_at FROM judicial.deliveries ORDER BY created_at DESC LIMIT 5;`
- mensagem no painel: `SELECT direction, status, "failureCode" FROM "Message" ORDER BY "createdAt" DESC LIMIT 5;`
- decisão da equipe: `SELECT action, "createdAt" FROM "AuditLog" ORDER BY "createdAt" DESC LIMIT 10;`
- log da aplicação: eventos `judicial.*` no terminal do `dev:juridico`.

Nunca cole telefone, CPF, conteúdo de mensagem de cliente ou segredo nas
anotações (guardrails 5.1).

## Roteiro

Classifique cada falha como **bloqueante, alta, média ou baixa**.

### Entrada e atendimento

|   # | Cenário                                   | Resultado esperado                                                                        | Status   |
| --: | ----------------------------------------- | ----------------------------------------------------------------------------------------- | -------- |
|   1 | Cliente novo manda a primeira mensagem    | Contato, lead na primeira etapa e conversa criados uma vez; opt-in de atendimento gravado | OK 23/09 |
|   2 | Cliente recebe o menu                     | Botões "Consultar processo" e "Falar com a equipe"; só serviços ativos na lista           | OK 23/09 |
|   3 | Cliente pede para falar com a equipe      | Conversa fica aguardando atendimento, equipe é notificada uma vez, menu não se repete     | OK 23/09 |
|   4 | Cliente manda a mesma mensagem duas vezes | Nada é duplicado (recebimento idempotente)                                                | OK 23/09 |

### Consulta processual

|   # | Cenário                                           | Resultado esperado                                                                     | Status   |
| --: | ------------------------------------------------- | -------------------------------------------------------------------------------------- | -------- |
|   5 | Cliente pede consulta de processo **sem** vínculo | Recusa educada; nenhuma informação do processo é revelada                              | OK 23/09 |
|   6 | Equipe aprova o vínculo no painel                 | Aprovação fica na auditoria com quem aprovou                                           | OK 23/09 |
|   7 | Cliente pede a consulta de novo                   | Consulta entra na fila e o worker executa                                              | OK 23/09 |
|   8 | Consulta conclui                                  | Resumo chega ao cliente; a primeira consulta **não** apresenta o passado como novidade | OK 23/09 |
|   9 | Consulta falha (tribunal fora do ar, captcha)     | Mensagem diz que não foi possível consultar e **não** afirma ausência de novidades     | OK 23/09 |
|  9a | Consulta de processo do **eproc** (captcha)       | O PaddleOCR resolve o captcha e a consulta conclui; sem ele, cai no cenário 9          | OK 23/09 |
|  10 | Vínculo revogado antes do envio                   | Nada é enviado                                                                         | OK 23/09 |

### Intimações do DJEN

|   # | Cenário                                        | Resultado esperado                                               | Status   |
| --: | ---------------------------------------------- | ---------------------------------------------------------------- | -------- |
|  11 | Varredura por OAB traz intimação               | Intimação aparece na tela com o inteiro teor                     | OK 23/09 |
|  12 | Intimação é ligada a um processo do escritório | Vínculo visível na tela do processo                              | OK 23/09 |
|  13 | Advogado aprova o aviso ao cliente             | Aviso curto é enviado; o resumo só sai quando o cliente responde | OK 23/09 |
|  14 | Cliente responde pedindo o resumo              | Resumo aprovado chega; nada é enviado sem aprovação              | OK 23/09 |

### Painel e atendimento humano

|   # | Cenário                                           | Resultado esperado                                                                   | Status   |
| --: | ------------------------------------------------- | ------------------------------------------------------------------------------------ | -------- |
|  15 | Atendente responde pelo painel                    | Cliente recebe; a mensagem sai de "Na fila" para "Enviada" na tela (entrega 019)     | OK 23/09 |
|  16 | Envio falha                                       | Painel mostra a falha com o código; "tentar de novo" devolve à fila                  | OK 23/09 |
|  17 | Envio incerto                                     | Não é repetido sozinho; o reenvio exige confirmação e fica na auditoria              | OK 23/09 |
|  18 | Fora da janela de 24 horas, sem template aprovado | Envio fica bloqueado e aparece no painel; nada sai escondido                         | Pendente |
|  19 | Cliente manda `SAIR`                              | Pendências canceladas, consentimento revogado; mensagem comum depois **não** reativa | OK 23/09 |

### Agenda

|   # | Cenário                             | Resultado esperado                                            | Status   |
| --: | ----------------------------------- | ------------------------------------------------------------- | -------- |
|  20 | Cliente agenda pelo WhatsApp        | Horários respeitam expediente e fuso; a reserva é única       | OK 23/09 |
|  21 | Reunião aparece no painel           | Agenda e detalhe do lead mostram o mesmo registro             | OK 23/09 |
|  22 | Equipe marca ou remarca pelo painel | Cliente recebe a confirmação (entrega 021)                    | OK 23/09 |
|  23 | Equipe conclui ou cancela a reunião | Histórico e auditoria registram; nada é enviado indevidamente | OK 23/09 |

### Administração e isolamento

|   # | Cenário                                          | Resultado esperado                                                                               | Status   |
| --: | ------------------------------------------------ | ------------------------------------------------------------------------------------------------ | -------- |
|  24 | Painel reflete o que aconteceu                   | Processos sem consulta, envios por situação e recebidas em 24h batem com o cenário (entrega 020) | OK 23/09 |
|  25 | Segundo escritório de teste                      | Não enxerga nenhum dado do primeiro em nenhuma tela                                              | OK 23/09 |
|  26 | Encerrar um escritório pela tela **Escritórios** | Exige o nome digitado, fica na auditoria e começa a contagem da retenção                         | OK 23/09 |
|  27 | Reiniciar a aplicação com dados do cenário       | Nada se perde; filas retomam de onde pararam                                                     | OK 23/09 |

## Achados

Numerados para o Status das tabelas acima. Falha classificada conforme a
seção "Roteiro": bloqueante, alta, média ou baixa.

### Achado 1 — falha de envio sem o código do provedor (alta)

Cenário 16, 23/09/2026. A Meta aceitou a mensagem, devolveu o `wamid` e três
segundos depois reportou falha pelo webhook de status. A entrega e a mensagem
do painel ficaram `FAILED` com `failure_code` **nulo**: o atendente via
"Falha no envio" e nenhuma causa, sem distinguir número inexistente de janela
vencida, conta bloqueada ou token expirado.

O código vinha da Meta e era lido pelo normalizador
(`packages/whatsapp/src/meta-cloud.provider.ts`), mas a camada do Jurídico o
descartava. **Corrigido em 23/09/2026** (entrega 024), com teste de regressão
nos dois níveis e confirmado no caminho real: a mesma falha voltou a
acontecer e gravou `131026`, o código da Meta para mensagem não entregável.

O cenário fechou nas duas metades: uma resposta do painel falhou, o link
"Tentar novamente" apareceu (porque foi escrita por pessoa), o clique gravou
`MESSAGE_REQUEUED` na auditoria e a entrega voltou à fila. Note que o reenvio
pela tela de **Conversas** audita como `MESSAGE_REQUEUED`; o da tela de
**Processos**, que aceita envio incerto mediante confirmação, audita como
`WHATSAPP_REQUEUED` (guardrails 3.4). São dois caminhos, não um.

### Achado 2 — o formulário de conexão exige o token a cada alteração (alta)

Ao tentar mudar só a versão da Graph, o painel exigiu reenviar **todos** os
campos, inclusive o token de acesso. Como a Meta mostra o token de usuário do
sistema uma única vez, quem não o guardou fora não consegue mais alterar nada
da conexão — inclusive cadastrar o `metaJudicialTemplateName` de que o
cenário 18 depende. O schema é `accessToken: z.string().min(1)` em
`apps/juridico-api/src/whatsapp-settings.controller.ts`. **Em aberto.**

### Achado 3 — "Tentar novamente" aparece onde não funciona (média)

Cenário 16. A tela de Conversas oferece "Tentar novamente" em qualquer
mensagem que falhou, mas o reenvio só aceita resposta digitada por pessoa
(`kind='PANEL_REPLY'`). Numa resposta automática o clique devolve
`Failed message is not available for retry.` — recusa correta, em inglês cru,
num botão que não deveria estar ali. **Corrigido em 23/09/2026**
(entrega 025): o link só aparece em mensagem escrita por pessoa, que é a
única que a fila reenfileira.

### Achado 5 — remarcar pelo WhatsApp percorria o funil inteiro (média)

Cenário 22, 23/09/2026. Quem já tinha reunião e pedia "Agendar consultoria"
recebia de novo a lista de serviços, escolhia um, recebia os horários,
escolhia um — e só então ouvia "Você já tem um horário marcado". A trava
existia, mas só no último passo (`book`).

**Corrigido em 23/09/2026** (entrega 026): a verificação passou a acontecer
ao pedir o agendamento, antes de listar serviços. A trava dentro do `book`
continua, sob o bloqueio do escritório — é ela que de fato impede reserva
dupla; a de cima existe para não fazer o cliente andar à toa.

### Achado 6 — cancelar ou concluir reunião não avisa o cliente (decisão)

Cenário 23. Marcar e remarcar pelo painel enviam confirmação ao cliente;
**cancelar e concluir não enviam nada**. No código, `enqueueConfirmation` é
chamado só na criação e no remarcar
(`packages/crm/src/appointments/appointments.service.ts`).

Para concluir, o silêncio faz sentido. Para cancelar, significa que o cliente
pode aparecer para uma reunião que não existe mais. **Corrigido em 23/09/2026**
(entrega 028), por decisão do responsável: cancelar avisa, concluir segue
calado.

### Achado 7 — envio cancelado não aparecia no Painel (baixa)

Cenário 24, 23/09/2026. O gráfico "envios por situação" agrupava oito das nove
situações da fila e deixava `CANCELED` de fora. A soma das barras ficava menor
que o total de envios, sem explicação na tela.

Cancelado não é falha nem entrega: é envio que o próprio sistema impediu —
vínculo revogado antes do envio (cenário 10) ou opt-out. Justamente o que a
equipe precisa ver para entender por que um cliente não recebeu.

**Corrigido em 23/09/2026** (entrega 027): barra própria, e um teste que exige
que **toda** situação da fila esteja em exatamente um grupo do gráfico — era o
que faltava para isto não voltar.

### Achado 8 — a confirmação prometia comandos que não existem (média)

Encontrado ao implementar o achado 6. O texto da confirmação de agendamento
terminava com "Caso queira remarcar ou cancelar, responda REMARCAR ou
CANCELAR". Nenhuma das duas palavras existe em `parseJudicialCommand`: as duas
caem em `help` e devolvem o menu. "CANCELAR" sozinho também não é opt-out — a
regra é `SAIR`, `PARAR` ou `CANCELAR MENSAGENS`.

Era o que estava por trás do sintoma relatado no cenário 22, de o cliente ser
jogado de volta na lista de serviços ao tentar remarcar.

**Corrigido em 23/09/2026** em dois passos. A entrega 028 tirou a promessa do
texto; a 029, por decisão do responsável, **criou os dois comandos de
verdade**, em autoatendimento completo: `REMARCAR` oferece os horários livres
e move a reunião, `CANCELAR` desmarca e libera o horário. O texto voltou a
citá-los, agora cumprindo o que promete.

### Achado 9 — remarcar respondia com o texto de marcar (média)

Encontrado pelo responsável em 23/09/2026, ao confirmar a entrega 029 no
WhatsApp. Mover a reunião respondia **"Agendamento confirmado: ... Data e
horário: ..."**, palavra por palavra igual à primeira marcação. Quem remarcou
duas vezes leu três confirmações iguais e concluiu que tinha três reuniões.

O banco mostrava o contrário: uma única linha em `Appointment` (`2ac963f7`),
`startsAt` movido de 25/09 08:00 para 25/09 17:00 e depois para 28/09 08:00,
nenhuma linha nova e dois `WHATSAPP_APPOINTMENT_RESCHEDULED` na auditoria. A
regra de uma reunião por conversa nunca foi violada — a mensagem é que não
deixava ninguém saber disso.

**Corrigido em 23/09/2026** (entrega 030): remarcar responde "Reunião
remarcada" e "Novo horário". Na mesma entrega, tocar num serviço de uma lista
antiga com reunião viva passou a parar na hora, em vez de oferecer horários
que a marcação recusaria no fim.

### Achado 10 — o limite de cinco por minuto responde com silêncio (média)

Encontrado em 23/09/2026. A automação descartava a sexta mensagem do mesmo
telefone dentro de um minuto (`messaging.ts`, `limited`) e **não respondia
nada**. Num teste real, a escolha do novo horário caiu nesse limite: seis
toques em 47 segundos, que é o ritmo normal de quem só aperta botões de menu.
O cliente ficava sem resposta e sem explicação.

O limite existe para conter abuso, mas não distinguia abuso de uso.

**Corrigido em 23/09/2026** (entrega 031), pela decisão do responsável: não
contar seleção de menu e avisar. Agora são dois tetos — cinco por minuto para
o que é **digitado** e vinte para o total —, e o teto das digitadas não
alcança um toque de menu, para quem escreveu demais continuar conseguindo
escolher um horário. Estourado o teto, entra um aviso curto
(`RATE_LIMIT_NOTICE`), **um por janela de um minuto**, no lugar do silêncio.

### Achado 11 — `juridico:migrate` recusava rodar no banco existente (alta)

Encontrado em 23/09/2026, ao aplicar a migration da entrega 031. As migrations
do schema `judicial` rodam **todas de novo** a cada execução, e cada arquivo
redefinia o `deliveries_kind_check` com a lista de tipos que conhecia. A
versão da migration 010 não conhece `PANEL_REPLY`; desde a entrega 019 existem
linhas desse tipo no banco. Resultado: a 010 passou a recusar os próprios
dados do banco, e **nenhuma migration nova podia ser aplicada** — nem no
desenvolvimento, nem, mais tarde, em produção. Sem relação com a entrega 031:
falhava igual sem ela.

**Corrigido em 23/09/2026** (entrega 031): 010 e 011 apenas derrubam o CHECK, e
a lista completa dos cinco tipos vive numa versão só, na migration mais nova.
Nenhum dado foi alterado. `bun run juridico:migrate` foi executado duas vezes
seguidas no `pacec_juridico`, com backup verificado antes.

## O que já está coberto por teste automático

Estes pontos não precisam ser provados de novo à mão; se falharem aqui, é
regressão e o teste correspondente deve ser corrigido junto:

| Assunto                                                    | Teste                                             |
| ---------------------------------------------------------- | ------------------------------------------------- |
| Isolamento entre escritórios no CRM                        | `packages/crm/src/isolation.integration.test.ts`  |
| Tela Escritórios não vaza dado de cliente                  | `apps/juridico-api/src/judicial-offices.test.ts`  |
| Fila, idempotência, opt-out, janela de 24h                 | `packages/judicial-store/src/store.test.ts`       |
| Resposta do painel e confirmação de reunião entram na fila | `store.test.ts` e `isolation.integration.test.ts` |
| Prazos de retenção                                         | `packages/judicial-store/src/retencao.test.ts`    |
| Números do Painel                                          | `isolation.integration.test.ts`                   |

O que a homologação prova e o teste não prova: **a mensagem chegando no
celular de uma pessoa**, o tribunal respondendo de verdade, o captcha, o texto
sendo compreensível e o tempo de resposta sendo aceitável.

## Dados criados pela própria homologação

O que foi encenado para exercitar um cenário fica registrado aqui, para que
ninguém depois leia como acontecimento real:

| O que                                                | Onde                                          | Situação           |
| ---------------------------------------------------- | --------------------------------------------- | ------------------ |
| Contatos e conversas de telefone fictício (DDD 20)   | `Contact`, `Conversation`, `judicial.inbound` | apagados em 23/09  |
| Entrega presa em `SENDING` para provocar o `UNKNOWN` | `judicial.deliveries`                         | apagada em 23/09   |
| Consultas com `request_key` `homologacao-*`          | `judicial.queries`                            | mantidas, 2 linhas |
| Escritório vizinho (teste de isolamento)             | `Organization`                                | encerrado em 23/09 |

As duas consultas `homologacao-*` ficam de propósito: são a evidência do
cenário 27. A primeira foi montada com um vínculo revogado por engano meu e
terminou `CANCELED / ACCESS_REVOKED` — sem ser sequer executada, o que de
quebra mostrou a revalidação do vínculo funcionando. A segunda, com vínculo
ativo, sobreviveu ao reinício e concluiu.

## Encerramento

A homologação só está concluída quando:

1. os 28 cenários têm evidência registrada;
2. não há falha bloqueante nem alta em aberto;
3. o responsável confirma **por escrito** que o fluxo é utilizável.

Só então caem as travas: `NODE_ENV=production`, túnel e domínio definitivos e
o repontamento do callback Meta — cada um com autorização própria
(guardrails 3.3 e 9).
