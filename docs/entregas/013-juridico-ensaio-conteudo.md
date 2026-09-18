# Entrega 013 — ensaio para gravação de conteúdo

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [`006-juridico-intimacao-processo.md`](006-juridico-intimacao-processo.md),
> [`005-juridico-intimacoes-djen.md`](005-juridico-intimacoes-djen.md).

Status: escrito, com typecheck e Prettier limpos. **Nenhum modo foi
executado**: o Docker estava desligado e o banco jurídico
(`pacec-juridico-db`) fora do ar durante o trabalho. Aguarda a execução e a
validação do responsável. Sem migration e sem rota nova na API.

Produto afetado: **Jurídico**, só `packages/judicial-store`, `package.json` e
documentação. Branch `feat/juridico-alertas-indicador` (a partir de
`63b7ea0`), a mesma das entregas 011 e 012, que ainda aguardam validação.

## Pedido

Gravar um vídeo do funcionamento com a mensagem chegando num **celular real**,
para gerar conteúdo. O processo é fictício; só o número que recebe é real.

## Por que não bastava o que já existia

- `bun run juridico:ensaio whatsapp` (entrega 006) faz exatamente esse fluxo,
  mas com etiquetas de ensaio à mostra: processo `9999999-99.2026.8.13.9999`,
  título "ENSAIO — entrega 006 (dados sintéticos)", vara "ENSAIO — vara
  sintética" e contato "ENSAIO — cliente de teste". O número do processo
  aparece também na mensagem que chega ao celular.
- O outro fluxo possível — cliente manda `CONSULTAR` e recebe o andamento —
  **não funciona com processo fictício**: o worker consulta o TJMG de verdade,
  a consulta falha e o cliente recebe mensagem de erro. Com processo fictício,
  o único fluxo gravável de ponta a ponta é o aviso de intimação + `VER`.

## O que foi feito

`packages/judicial-store/src/ensaio-conteudo.ts`: mesma mecânica do
`ensaio-intimacao.ts` (publicação sintética + `linkCommunicationsToCases`),
com textos apresentáveis e o cadastro do número feito pelo responsável no
painel, não pelo script.

| Modo        | O que faz                                                                                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `processo`  | Cria o processo fictício `5001427-27.2026.8.13.0024` — "Ação de indenização — atraso na entrega de imóvel", 3ª Vara Cível de BH, responsável = primeiro advogado com OAB vinculada. Não cria contato. |
| `intimacao` | Publica a intimação sintética ligada a esse processo e cancela a consulta na mesma transação. Recusa se não houver contato autorizado.                                                                |
| `estado`    | Imprime processo, contatos autorizados, intimações do ensaio, consultas e envios.                                                                                                                     |
| `limpar`    | Remove envios, snapshots, consultas, alertas, vínculos, notificações, a intimação sintética e o processo.                                                                                             |

Dois passos em vez de um porque o responsável cadastra o próprio número no
painel, entre eles — o número não passa pelo agente.

## Proteções (as mesmas da entrega 006)

- A consulta criada pelo cruzamento nasce `CANCELED` com
  `error_code='ENSAIO_SEM_CONSULTA'`, na mesma transação da publicação: o
  worker nunca a pega e **nada é consultado no TJMG**.
- `NODE_ENV=production` é recusado; o banco de destino é impresso antes de
  qualquer escrita (`describeDatabaseTarget`, sem senha).
- Nenhuma mensagem sai sozinha: o envio só acontece quando alguém aprova o
  aviso no painel, e passa pelas regras de sempre (janela de 24 horas,
  consentimento, opt-out, circuit breaker).
- O que o ensaio criou é identificado por marcadores, não por texto na tela: o
  número do processo e `djen_id ≥ 9.500.000.000.000` (acima da faixa
  `9.000.000.000.000` usada pelo ensaio da 006, para as duas limpezas não se
  confundirem).
- `limpar` **não apaga o contato**: é um número real, que pode estar em uso em
  outros processos.

## Roteiro da gravação

1. `docker start pacec-juridico-db` e `bun run dev:juridico` — o **worker**
   precisa estar de pé, é ele que entrega as mensagens.
2. Túnel ativo apontando para a porta 3101, e o callback do aplicativo Meta
   nessa URL + `/webhooks/juridico/meta` (guardrails 5.2).
3. `bun run juridico:ensaio-conteudo processo`.
4. No painel: Processos → o processo → **Autorizar outro contato** → o número
   que vai receber.
5. Do celular, mandar qualquer mensagem para o número do escritório: isso abre
   a janela de 24 horas. A conexão `conexao-de-teste` **não tem template jurídico
   cadastrado**, então fora da janela o aviso fica bloqueado.
6. `bun run juridico:ensaio-conteudo intimacao`.
7. No painel: Processos → o processo → **Intimações do DJEN** → revisar o
   resumo que vai ao cliente e aprovar o envio.
8. O celular recebe o aviso curto; responder `VER` para receber o resumo.
9. Ao terminar: `bun run juridico:ensaio-conteudo limpar`.

| Onde                                             | Mudança                                       |
| ------------------------------------------------ | --------------------------------------------- |
| `packages/judicial-store/src/ensaio-conteudo.ts` | Script novo, quatro modos                     |
| `package.json`                                   | Script `juridico:ensaio-conteudo`             |
| `docs/juridico-runtime.md`                       | Aponta o ensaio de conteúdo ao lado do da 006 |
| `docs/entregas/006-…`                            | Link para este documento na seção de ensaio   |
| `guardrails.md` (tabela 2.4)                     | Linha da área "ensaio para gravação"          |

## Ajuste acompanhante: título do Painel

Na mesma branch, o título do Painel ("Bom trabalho, <nome>.") estava com 48 a
68px e destoava do resto. Passou a usar a mesma medida dos títulos das outras
telas — `clamp(27px, 3vw, 38px)` no computador e `clamp(24px, 7vw, 30px)` até
720px — no bloco de tipografia que tem precedência
(`apps/juridico-web/app/styles/refinements.css`). Só CSS do Jurídico.

## Ambiente demo das capturas de tela (fora do repositório)

As imagens de cada tela do painel, para uso como criativo, saíram de um
ambiente separado, que **não** está versionado e não toca no banco real:

- container `pacec-juridico-demo-db` (Postgres 17, `127.0.0.1:5545`, banco
  `pacec_juridico_demo`), criado fora do `docker-compose.yml`, como o
  `pacec-juridico-db`;
- worktree `<diretorio-local-da-demo>` com `.env.juridico` próprio (segredos
  gerados, API 3201, painel 3202), onde ficam os scripts descartáveis:
  `seed-demo.ts` (escritório, equipe, leads, conversas, processos e
  intimações fictícios), `flow-demo.ts` (fluxo ponta a ponta com coletor e
  envio simulados) e as capturas com Playwright;
- imagens em `<diretorio-local-das-imagens>`, nos temas claro e escuro.

Se esse material tiver de sobreviver à worktree, precisa virar decisão
registrada e entrar no repositório — hoje ele é descartável de propósito.

## Verificações executadas

| Verificação                                         | Resultado       |
| --------------------------------------------------- | --------------- |
| `bun run --filter @pacec/judicial-store typecheck`  | Sem erro        |
| Prettier em `ensaio-conteudo.ts` e no CSS do painel | Sem apontamento |

## O que NÃO foi testado

- **Nenhum modo do script rodou**: o Docker Desktop estava desligado e o banco
  jurídico fora do ar. Falta rodar `processo`, `intimacao`, `estado` e
  `limpar` contra o banco real.
- Nenhuma mensagem foi enviada a ninguém; nenhum dado foi criado ou alterado
  no banco jurídico.
- `bun run check` completo não rodou nesta entrega.

## Operação

`packages/judicial-store` mudou, então quem já estiver com `dev:juridico` no ar
precisa reiniciá-lo antes de usar o script (`bun --watch` da API não recarrega
pacotes do workspace). O script em si roda fora do `dev:juridico`.

## Reversão

Reverter o commit remove o script e a linha do `package.json`. Se um ensaio
já tiver sido gravado no banco, rode `limpar` **antes** de reverter — depois
não haverá comando para isso, e a limpeza teria de ser manual pelos dois
marcadores (número do processo e faixa de `djen_id`).
