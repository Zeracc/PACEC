# Entrega 031 — limite com explicação, conversa sem laço e funil que anda

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 030](030-juridico-texto-de-remarcacao.md),
> [homologação do Jurídico](../juridico-homologation.md).

Status: implementado e verificado por teste em 23/09/2026. **Pendente de
confirmação no WhatsApp e no painel pelo responsável.**

Branch `fix/juridico-atendimento-menos-robotizado`.

## O pedido

Lista de melhorias do responsável, 23/09/2026, com sete pontos. Duas decisões
foram dele, tomadas antes do trabalho começar:

1. **Achado 10** (limite de cinco por minuto respondendo silêncio): corrigir
   **não contando seleção de menu e avisando**, em vez de só elevar o teto.
2. **LLM**: **não** nesta rodada. O resumo da consulta e as respostas fora do
   menu foram melhorados de forma determinística. A decisão sobre integrar um
   modelo continua aberta e agora fica melhor informada.

## O que mudou

### 1. O limite por minuto explica, e não barra quem usa o menu

`judicial.inbound` ganhou `from_menu` (migration 012), marcado quando a
mensagem é o toque num botão ou numa linha de lista — o que
`isJudicialMenuSelection` decide, com a mesma leitura que o parser usa para
resolver o comando.

São **dois tetos**, porque são dois riscos diferentes:

| Teto          | Vale para           | O que contém                        |
| ------------- | ------------------- | ----------------------------------- |
| 5 por minuto  | só o que é digitado | Quem escreve sem parar              |
| 20 por minuto | tudo                | Quem repete o mesmo toque sem parar |

O teto das digitadas **não alcança** um toque de menu: quem escreveu demais
continua conseguindo escolher um horário no minuto seguinte. Era exatamente o
caso do achado — seis toques em 47 segundos escolhendo horário.

Quando um teto estoura, a resposta deixou de ser o silêncio: entra uma entrega
`RATE_LIMIT_NOTICE` com "Chegaram muitas mensagens em pouco tempo…". **Uma por
janela de um minuto**, não uma por mensagem.

### 2. O resumo da consulta fala com o cliente

`formatJudicialSummary` era uma ficha técnica ("Consulta pública TJMG — …",
"Documentos disponíveis: 12. Novos: 1; conteúdo alterado: 0"). Passou a dizer
o que foi feito, o que mudou e para onde ir com a dúvida:

- abre com o que aconteceu ("Consultei o seu processo … no sistema do TJMG,
  agora (23/09/2026, 14:32)"), no **fuso do escritório**, não no do servidor;
- separa os quatro casos em português: primeira consulta (que não anuncia o
  passado como novidade, guardrails 3.4), movimentação nova, mudança sem
  movimentação nova, e nada mudou — este último passou a **mostrar a última
  movimentação registrada** em vez de só dizer que não houve novidade;
- ordena o histórico pela data quando todas as datas são entendidas, e só
  então diz "mais recentes"; mostra `10/09/2026` em vez de
  `10/09/2026 14:32:05`;
- conta documentos em frases ("Entraram 2 documentos novos.") e fecha com
  "…responda FALAR COM A EQUIPE", que antes não existia.

A **descrição de cada movimentação continua saindo como o tribunal escreveu**.
Sem LLM não há como reescrever o jargão do TJMG sem inventar conteúdo, e num
produto jurídico inventar é pior do que ser técnico. O que mudou é a moldura.

O texto de falha também mudou, mantendo a regra: "…não quer dizer que não
houve novidade no seu processo — quer dizer que não consegui ver."

### 3. "Obrigado" e "OK" não recomeçam o atendimento

Novo comando `ack` no parser, depois de todos os outros: agradecimento,
confirmação e mensagem só de emoji. A resposta depende de onde a conversa
parou — equipe avisada, reunião marcada, ou nada pendente — e **nunca traz o
menu**. Número solto continua indo para o menu de propósito: é escolha de uma
opção que não existe mais. "SIM" também ficou de fora: pode ser resposta a uma
pergunta feita por uma pessoa do escritório.

### 4. Consulta sem vínculo avisa a equipe de verdade

Pedir consulta sem vínculo aprovado respondia "Fale com o escritório" e **não
avisava ninguém**. O cliente respondia "OK" e caía no menu, recomeçando o
atendimento — o ponto 5 da lista. Agora registra o pedido na conversa
(`humanRequestReason` `JUDICIAL_GRANT_MISSING`, ou `JUDICIAL_GRANT_DENIED`
quando a concessão é recusada na execução), notifica a equipe e responde
dizendo isso. É a lição do achado 8: o texto cumpre o que promete.

### 5. O funil anda sozinho

O lead nascia em "Novo contato" e ficava lá para sempre. Agora:

| Evento                                               | Etapa          |
| ---------------------------------------------------- | -------------- |
| Consulta pedida, reunião marcada, equipe pedida      | Em atendimento |
| Escritório aprova o vínculo do contato a um processo | Cliente        |

Só anda para frente, nunca sai de uma etapa final e **nunca cria etapa**:
escritório que renomeou o funil simplesmente não é movido. Cada movimento
entra em `LeadHistory` como `PIPELINE_STAGE_CHANGED_AUTOMATICALLY`. O pipeline
criado por fallback no primeiro recebimento passou a ter as mesmas quatro
etapas do `bootstrap-office.ts` — antes criava só a primeira, e não havia para
onde andar.

### 6. Remarcar no painel deixou de ser campo livre

A tela Agenda pedia o horário num `window.prompt` que aceitava qualquer texto.
Agora o botão abre um cartão na própria linha com **os horários livres do
escritório** (`GET /appointments/:id/slots`, o mesmo `availableSlots` que o
WhatsApp usa) e, ao lado, um campo de data e hora para o horário combinado
fora do expediente. O campo é lido **no fuso do escritório**, não no de quem
digita (`officeTimeToUtc`), e tem `min` no agora daquele fuso.

### 7. A aba Clientes mostra o processo vinculado

`GET /judicial/contacts/cases` devolve, por contato, os processos que ele já
pode acompanhar. A coluna "Processo jurídico" lista os números e o botão vira
"Cadastrar outro processo". Antes oferecia "Cadastrar processo" mesmo para
quem acabara de ser vinculado a um.

### 8. Defeito anterior encontrado: `juridico:migrate` estava quebrado

Ao aplicar a migration 012 no banco de desenvolvimento, o comando falhou — e
**falhava igual sem ela**. As migrations do schema `judicial` rodam todas de
novo a cada execução, e cada arquivo redefinia o `deliveries_kind_check` com a
lista de tipos que conhecia. A versão da 010 não conhece `PANEL_REPLY`, e
desde a entrega 019 existem linhas desse tipo: a 010 passou a recusar os
próprios dados do banco, bloqueando **qualquer** migration nova.

Correção: 010 e 011 só **derrubam** o CHECK; a lista completa dos cinco tipos
vive numa versão só, na migration mais nova. Nenhum dado foi alterado. Isto
teria bloqueado a implantação em produção do mesmo jeito.

## Verificação executada

| O que                                                    | Resultado                                                                                                                                    |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run check`                                          | 23 tarefas, 0 falhas                                                                                                                         |
| `bun run test:juridico`                                  | 179 + 24 testes, 0 falhas                                                                                                                    |
| `packages/judicial-store/src/store.test.ts`              | 31 testes, 247 asserções, 0 falhas                                                                                                           |
| `packages/judicial/src/messaging.test.ts`                | 25 testes no pacote, 0 falhas                                                                                                                |
| `test:crm` (PostgreSQL real)                             | 15 testes, 0 falhas                                                                                                                          |
| Backup verificado do `pacec_juridico` antes da migration | 32 tabelas conferidas linha a linha                                                                                                          |
| `bun run juridico:migrate` no banco real                 | Aplicada; reaplicada em seguida sem erro                                                                                                     |
| `bun run dev:juridico` real                              | API 3101 e painel 3102 subiram; rotas novas mapeadas; `/leads` e `/appointments` compilaram e responderam 200; processos encerrados ao final |

Testes de regressão novos: limite por minuto (digitação conta, menu não, aviso
uma vez por janela, teto do total continua valendo), agradecimento que não
devolve o menu, funil que anda ao marcar reunião e ao aprovar vínculo, etapa
final que a automação não desfaz, consulta sem vínculo que avisa a equipe e o
"OK" seguinte que não volta ao menu, conversão de fuso do campo de remarcar e
agrupamento dos processos por contato.

## O que **não** foi feito

- **Nenhum envio real pelo WhatsApp.** A validação ponta a ponta com payload
  sintético contra a aplicação em execução **não** foi feita: o worker estava
  ativo e a entrega gerada seria despachada pela conexão Meta real, o que
  exige autorização (guardrails 7.6 e 9). Os mesmos caminhos estão cobertos
  por teste contra SQL real.
- **Nada no painel foi usado com sessão de navegador.** As duas telas foram
  compiladas e carregadas; clicar em "Reagendar" e ver os horários é parte da
  confirmação do responsável.
- **Nenhum LLM.** Ponto 2 da lista continua aberto: se o texto novo ainda
  parecer robotizado, a decisão volta com o custo e o risco medidos.
- `bun run format:check` continua acusando **24 arquivos** de `main`,
  nenhum deles tocado aqui. Formatá-los seria mudança fora do escopo.

## Como reverter

`git revert` do commit. O banco fica com a coluna `from_menu` e o CHECK
consolidado, ambos inertes para o código antigo — nenhum `DROP` é necessário.
