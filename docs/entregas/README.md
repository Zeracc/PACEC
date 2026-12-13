# Registro de entregas do PACEC

Índice dos documentos de entrega e do que já foi enviado ao repositório.
Cada entrega tem um documento próprio com pedido, desenho, verificações
executadas, o que **não** foi testado e como reverter. Antes de mexer em
qualquer área, leia [`guardrails.md`](../../guardrails.md) e o documento da
área (tabela 2.4).

## Entregas

| #                                                     | Assunto                                                                                  | Produto  | Estado                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------- |
| [001](001-juridico-runtime.md)                        | Runtime jurídico isolado: painel, API, worker e fila                                     | Jurídico | Em uso local; produção pendente de homologação                          |
| [002](002-juridico-whatsapp.md)                       | Consulta processual pelo WhatsApp com vínculo autorizado                                 | Jurídico | Em uso local                                                            |
| [003](003-juridico-separacao-atendimento-whatsapp.md) | Separação Contábil/Jurídico e atendimento pelo painel                                    | Ambos    | Aplicada                                                                |
| [004](004-juridico-catalogo-servicos.md)              | Catálogo de serviços e agendamento pelo WhatsApp                                         | Jurídico | Em uso local                                                            |
| [005](005-juridico-intimacoes-djen.md)                | Intimações do DJEN por OAB (varredura e tela)                                            | Jurídico | Em uso local                                                            |
| [006](006-juridico-intimacao-processo.md)             | Intimação ligada ao processo e aviso revisado ao cliente                                 | Jurídico | Conferida ponta a ponta em 16/09/2026, com envio real autorizado        |
| [007](007-juridico-reprocessamento-painel.md)         | Reprocessar consulta e reenviar mensagem pelo painel                                     | Jurídico | Verificada por teste; sem uso no navegador com sessão                   |
| [008](008-juridico-equipe-advogados.md)               | Advogados e OABs na Equipe, processos citados por OAB                                    | Jurídico | Validada pelo responsável no painel em 16/09/2026                       |
| [009](009-juridico-remover-acompanhamentos.md)        | Remoção de Acompanhamentos (follow-ups) do Jurídico                                      | Jurídico | Verificada por teste e subida; aguarda validação no painel              |
| [010](010-juridico-cliente-sem-whatsapp.md)           | Cliente sem WhatsApp (CPF/RG) e tela do processo limpa                                   | Jurídico | Verificada por teste e subida real; aguarda validação no painel         |
| [011](011-juridico-intimacao-leads-icones.md)         | Cartão da intimação, lead abrindo a conversa e ícones                                    | Jurídico | Verificada por teste e build; aguarda validação no painel               |
| [012](012-juridico-indicador-alertas.md)              | Quantidade de alertas não lidos no sino do menu                                          | Jurídico | Verificada por teste e build; aguarda validação no painel               |
| [013](013-juridico-ensaio-conteudo.md)                | Ensaio para gravação de conteúdo e título do Painel                                      | Jurídico | Typecheck e Prettier; script ainda não executado                        |
| [014](014-juridico-implantacao-container.md)          | Implantação em container, backup verificado e separação de dados                         | Jurídico | Verificada com a pilha em execução; aguarda validação do responsável    |
| [015](015-juridico-separacao-trava.md)                | Separação do Jurídico, etapa 1: teste que trava dependências                             | Jurídico | Verificada por teste e mutação; aguarda validação do responsável        |
| [016](016-juridico-separacao-banco.md)                | Separação do Jurídico, etapa 2: schema, migrations e repositórios                        | Jurídico | Verificada por teste; runtime ainda não usa (etapa 3)                   |
| [017](017-juridico-separacao-religar.md)              | Separação do Jurídico, etapa 3: religar ao banco próprio                                 | Jurídico | Banco local migrado e subida real; aguarda validação do responsável     |
| [018](018-juridico-separacao-limpeza.md)              | Separação do Jurídico, etapa 4: fim dos eventos na outbox                                | Jurídico | Verificada por teste; achou defeito na resposta pelo painel             |
| [019](019-juridico-resposta-pelo-painel.md)           | Resposta digitada no painel volta a ser enviada ao cliente                               | Jurídico | Enviada de verdade e validada pelo responsável em 22/09/2026            |
| [020](020-juridico-painel-numeros-reais.md)           | Painel com os números do Jurídico no lugar dos do Contábil                               | Jurídico | Verificada por teste e no navegador; aguarda validação                  |
| [021](021-juridico-poda-tabelas-contabeis.md)         | Poda das 8 tabelas do Contábil no banco do Jurídico                                      | Jurídico | Aplicada no banco local; aguarda validação do responsável               |
| [022](022-juridico-repositorio-proprio.md)            | Separação do Jurídico, etapa 5: repositório próprio com histórico                        | Jurídico | Gerado e verificado em clone descartável; publicar é decisão sua        |
| [023](023-juridico-ocr-na-pilha.md)                   | OCR na pilha em container (captcha do eproc)                                             | Jurídico | Container subido e verificado; aguarda validação do responsável         |
| [024](024-juridico-codigo-da-falha.md)                | Código do provedor na falha de envio (achado 1 da homologação)                           | Jurídico | Corrigido e testado; falta conferir no painel após reiniciar            |
| [025](025-juridico-reenvio-so-onde-funciona.md)       | "Tentar novamente" só onde o reenvio funciona (achado 3)                                 | Jurídico | Corrigido e testado; falta conferir no painel                           |
| [026](026-juridico-agendar-com-horario-marcado.md)    | Agendar com horário já marcado responde na hora (achado 5)                               | Jurídico | Corrigido e testado; falta conferir no WhatsApp após reiniciar          |
| [027](027-juridico-envio-cancelado-no-painel.md)      | Envio cancelado passa a aparecer no gráfico do Painel (achado 7)                         | Jurídico | Corrigido e testado; falta conferir no Painel                           |
| [028](028-juridico-aviso-de-cancelamento.md)          | Cliente avisado quando a reunião é cancelada (achados 6 e 8)                             | Jurídico | Implementado e testado; falta conferir no painel após reiniciar         |
| [029](029-juridico-remarcar-e-cancelar.md)            | REMARCAR e CANCELAR pelo WhatsApp, em autoatendimento (achado 8)                         | Jurídico | Confirmado no WhatsApp em 23/09/2026: a reunião é movida, não duplicada |
| [030](030-juridico-texto-de-remarcacao.md)            | Remarcar diz que remarcou, e a trava vale para a lista antiga (achado 9)                 | Jurídico | Implementado e testado; falta conferir no WhatsApp após reiniciar       |
| [031](031-juridico-atendimento-menos-robotizado.md)   | Limite com explicação (achado 10), conversa sem laço, funil que anda, remarcar no painel | Jurídico | Implementado e testado; falta conferir no WhatsApp e no painel          |

## O que foi enviado em 16/09/2026

Nenhum commit foi para `main`. Duas branches, para revisão separada:

| Branch                             | Commit    | Conteúdo                                                                                   |
| ---------------------------------- | --------- | ------------------------------------------------------------------------------------------ |
| `feat/juridico-intimacao-processo` | `e6330ad` | Entregas 006 e 007 (mexem nos mesmos arquivos de fila, mensagens, painel e documentação)   |
| `feat/juridico-funil-quadro`       | `49f2fca` | Quadro do funil: filtro por escopo, ocultar etapas, visão guardada no navegador e arrastar |

O quadro do funil estava pendente na árvore de trabalho desde 15/09/2026 e
ganhou branch própria por não ter relação com as entregas 006/007. Como
alteração pendente ele sumia da tela a cada troca de branch, então o mesmo
commit foi trazido para `feat/juridico-intimacao-processo` (`fd18c1a`): as
duas branches carregam esse trabalho, e a revisão dele pode ser feita na
branch própria.

### Verificação antes do envio

| Comando                         | Resultado                                             |
| ------------------------------- | ----------------------------------------------------- |
| `bun run lint`                  | 21/21                                                 |
| `bun run typecheck`             | 21/21                                                 |
| `bun run test:juridico`         | 122 testes + 5 da API, 0 falhas                       |
| `bun run build`                 | 21/21                                                 |
| `bun run juridico:concorrencia` | 18 verificações em PostgreSQL real, banco descartável |

`bun run format:check` do repositório inteiro continua falhando por causa do
`core.autocrlf=true` no Windows (registrado desde a entrega 005); os arquivos
alterados passam pelo Prettier.

## Pendente depois deste envio

1. **Aplicar a migration 010** no banco jurídico (`bun run juridico:migrate`,
   com backup antes) e **reiniciar `bun run dev:juridico`** — a API não
   recarrega `packages/*`, então as rotas novas só existem depois do
   reinício.
2. **Template `UTILITY` aprovado** na conexão ativa: `metaJudicialTemplateName`
   está vazio, então aviso fora da janela de 24 horas fica `BLOCKED`. O
   caminho do template segue sem teste.
3. **Limpeza do ensaio**: `bun run juridico:ensaio limpar` remove a
   publicação sintética e os alertas dela. O processo
   `<NUMERO_CNJ_AUTORIZADO_PARA_TESTE>` continua com o advogado responsável definido
   no ensaio.
4. **Reprocessamento no navegador com sessão** e **reenvio com envio real**
   não foram exercitados.
5. **CAPTCHA do eproc** e coleta simultânea de vários processos seguem sem
   homologação; o CAPTCHA será tratado em outro repositório, por decisão do
   responsável.

## Entrega 008 enviada em 16/09/2026

| Branch                           | Commit    | Conteúdo                                                                                              |
| -------------------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| `feat/juridico-equipe-advogados` | `9f68557` | Equipe em abas Acessos e Advogados, cadastro de advogado com OAB conferida no DJEN, processos por OAB |

Criada a partir de `feat/juridico-intimacao-processo` (`1a8f6a3`), porque
depende das entregas 005 a 007. Validada pelo responsável no painel: Equipe e
cadastro, interface, filtro e acesso por papel (`MANAGER` não vê o que `ADMIN`
vê). Sem migration.

**Merge em `main` em 16/09/2026** (`git merge --no-ff`), por decisão do
responsável de que toda entrega termina com commit, push e merge (guardrails,
seção 10). Como a branch saiu de `feat/juridico-intimacao-processo`, o merge
também levou a `main` as entregas 006 e 007 e o quadro do funil (`fd18c1a`,
mesmo conteúdo de `feat/juridico-funil-quadro`).

## Entregas 009 e 010 integradas em 17/09/2026

| Branch                                  | Commit    | Conteúdo                                                                      |
| --------------------------------------- | --------- | ----------------------------------------------------------------------------- |
| `feat/juridico-remover-acompanhamentos` | `bb6e3b3` | Entrega 009: tela Acompanhamentos e rotas de follow-up saem do Jurídico       |
| `feat/juridico-cliente-sem-whatsapp`    | `14dfd7d` | Entrega 010: cliente sem WhatsApp por CPF/RG, contatos, consultas e intimação |

Feitas em paralelo por duas sessões, a partir de `main` (`65e95d1`), sem
arquivo de código em comum. Merge `--no-ff` das duas em `main`, a pedido do
responsável; o único conflito foi uma linha em cada tabela deste README e da
tabela 2.4 do `guardrails.md`, resolvido mantendo as duas. A validação
completa (`bun run check`) rodou sobre o resultado integrado. A migration 011
da entrega 010 já está aplicada no banco jurídico local. A validação das telas
no painel pelo responsável segue pendente nas duas entregas.

## Entrega 011 em 17/09/2026

| Branch                                | Base                                             | Conteúdo                                                                                   |
| ------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `feat/juridico-processo-leads-icones` | `fix/juridico-intimacao-espacamento` (`94c3631`) | Cartão da intimação em blocos, lead abrindo a conversa (404), Conversas sem H1, ícones SVG |

A branch leva junto o `94c3631` (espaçamento do inteiro teor e tema escuro),
que mexe no mesmo cartão e ainda não estava em `main`. Commit, push e merge
em `main` depois da validação do responsável no painel.

## Entrega 012 em 17/09/2026

| Branch                            | Base                                              | Conteúdo                                        |
| --------------------------------- | ------------------------------------------------- | ----------------------------------------------- |
| `feat/juridico-alertas-indicador` | `feat/juridico-processo-leads-icones` (`877b56f`) | Quantidade de alertas não lidos no sino do menu |

Saiu da branch da 011, que ainda aguarda validação e roda no painel do
responsável; o merge em `main` leva as duas. Commit, push e merge depois da
validação no painel.

## Entrega 013 em 18/09/2026

| Branch                            | Base                            | Conteúdo                                                  |
| --------------------------------- | ------------------------------- | --------------------------------------------------------- |
| `feat/juridico-alertas-indicador` | commit `63b7ea0` da própria 012 | Ensaio para gravação de conteúdo e título do Painel menor |

Continua na mesma branch das entregas 011 e 012, que ainda aguardam validação;
o merge em `main` leva as três. O script do ensaio de conteúdo **ainda não foi
executado** (Docker desligado durante o trabalho). Commit, push e merge depois
da execução e da validação do responsável.
