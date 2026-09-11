# EprocCollector — entrega pro PACEC

Implementa `JudicialCollector` pra consulta pública do eproc/TJMG (1º grau —
comarcas que usam e-Proc em vez de PJe). Testado de ponta a ponta contra o
site real (não é mock): **32 movimentos, 3 documentos, `complete: true`**,
em ~120s numa chamada fria.

> Nota: esta seção descreve a versão original do POC (áudio do captcha +
> Whisper). Isso foi trocado depois por Tesseract local e, mais recentemente,
> por PaddleOCR sobre a imagem do captcha (ver seção "Captcha" abaixo e
> `src/ocr.ts`) — o resto deste README ainda reflete o estado do POC e não
> foi revisado nessa troca.

## Como instalar no monorepo

1. Mover esta pasta inteira pra `packages/eproc-collector/` (ajustar o
   `name` do `package.json` se a convenção de vocês for diferente de
   `@pacec/eproc-collector`).
2. `npm install` (ou o gerenciador que vocês usam) — as deps estão listadas
   no `package.json`.
3. Rodar `npm run build` (compila `src/` pra `dist/` via `tsc`) — ou trocar
   pelo pipeline de build que os outros pacotes do monorepo já usam.
4. Registrar `EprocCollector` onde quer que o `TjmgCollector` seja
   registrado/injetado hoje (não vi esse ponto de registro, então não sei
   o nome exato — provavelmente algo tipo um mapa `tribunal -> collector`
   no `apps/juridico-worker`).

## Decisões que tomei e PRECISAM da sua confirmação

- **`tribunal: 'TJMG_1G_EPROC'`** — a union em `judicial/src/index.ts` hoje
  só tem `'TJMG_1G'` (usado pelo PJe). Adicionei um literal novo em vez de
  reusar o mesmo, já que eproc e PJe são sistemas diferentes rodando em
  domínios diferentes dentro do TJMG. Precisa desse type entrar na union
  de `JudicialSnapshot['tribunal']` pra compilar no monorepo de verdade.

- **Sem dados de capa/partes/assuntos** — o `JudicialSnapshot` de vocês só
  tem `movements`/`documents`. A versão original deste extrator (POC
  standalone) também coletava capa do processo, partes, assuntos e
  informações adicionais — cortei tudo isso pra bater exatamente com o
  contrato. Se quiserem aproveitar depois, dá pra reintroduzir numa função
  separada fora do `collect()`, sem mexer no shape do snapshot.

- **`description` dos movements** — não existe campo próprio pro número do
  evento do eproc (só `occurredAt`/`description`/`documentReference`), e
  achei importante não perder essa informação (é o identificador mais
  estável que o eproc tem por movimento). Prefixei como
  `"[Evento 27] Julgado procedente o pedido..."`. Se isso atrapalhar algum
  parsing/dedup que vocês já façam em cima de `description`, é só tirar o
  prefixo em `src/extraction.ts` (função `extrairEventos`).

- **`occurredAt` como `-03:00` fixo** — não vi como o `TjmgCollector` trata
  fuso (o formato `dd/mm/yyyy hh:mm:ss` é o mesmo no PJe). Assumi horário
  de Brasília sem DST (extinto em 2019). Confirma se bate com a convenção
  de vocês (`src/extraction.ts`, função `paraIso`).

- **Classe de erro** — não vi a classe de erro real do `TjmgCollector`
  (você não mandou o arquivo, só o resumo). Criei
  `JudicialCollectorError extends Error` com um `code` (`EPROC_CAPTCHA_FAILED`,
  `INCOMPLETE_MOVEMENTS`, `INCOMPLETE_DOCUMENTS`, `EPROC_INVALID_PROCESS_NUMBER`,
  `EPROC_UNEXPECTED_PAGE`, `EPROC_AUDIO_CAPTCHA_INVALIDO`) em `src/errors.ts`.
  Troquei os dois nomes que vocês já citaram (`INCOMPLETE_MOVEMENTS`/
  `INCOMPLETE_DOCUMENTS`) pra bater; se a classe real for outra (de
  `@pacec/judicial`, por exemplo), troca o import em `src/errors.ts` e nos
  outros arquivos que a usam.

- **`playwright-extra` + stealth** — mantive porque foi o que validei no
  POC, mas nunca cheguei a provar que é estritamente necessário pro eproc
  (o `TjmgCollector` aparentemente não usa). Se quiserem uma dependência a
  menos, troca `chromium` de `playwright-extra` por `chromium` de
  `'playwright'` puro em `src/index.ts` e testa se o captcha continua
  resolvendo — não deve mudar nada na lógica, só a origem do `launch()`.

- **Sem coluna de CPF/documento da parte** — não precisei: a consulta
  pública do eproc funciona só com o número do processo (igual ao PJe),
  CPF é opcional e só serve pra restringir resultado quando a busca por
  número sozinho é ambígua — não é o caso aqui, já que `collect()` só
  recebe `processNumber`. Não acho que a coluna `party_document` sugerida
  no ponto 7 seja necessária pro eproc.

## O que difere do TjmgCollector, propositalmente

- **Captcha** (estado atual, diferente do resto desta seção): a imagem do
  captcha vem embutida como `data:image/png;base64` no próprio HTML
  (`#lblInfraCaptcha img`), é escalada 4x no navegador e enviada pro
  serviço HTTP autohospedado de PaddleOCR (`src/ocr.ts`) — o MESMO
  container que o PACEC Contábil já usa pro OCR de documentos
  (`docker-compose.yml`, serviço `ocr`), configurado via
  `PADDLEOCR_API_URL`/`PADDLEOCR_API_TOKEN`. Duas abordagens anteriores já
  foram tentadas e abandonadas: áudio + Whisper local (`src/whisper.ts`,
  removido) e depois Tesseract local (`tesseract.js`, removido — ~15-20%
  de acerto por tentativa contra captchas reais). Se a tentativa for
  rejeitada, recarrega a página (só assim se gera um captcha novo, não tem
  botão de "atualizar" separado) e tenta de novo — até 5x por padrão
  (`EprocCollectorOpcoes.tentativasCaptcha`). Esgotou as tentativas: lança
  `EPROC_CAPTCHA_FAILED` — sem fallback manual (não tem tela num worker),
  o `attempts` do job em `judicial.queries` cobre a repetição em nível
  acima.

- **Paginação de eventos com rótulo variável**: "Clique aqui para listar
  todos os eventos" (um clique só) num processo, "Clique aqui para
  carregar mais páginas" (paginação de verdade, pode repetir) em outro —
  validado ao vivo contra os dois casos reais. `src/extraction.ts` trata
  os dois com um loop até o link sumir ou bater um limite de segurança (50
  cliques — lança `INCOMPLETE_MOVEMENTS` se bater o limite, nunca devolve
  lista truncada silenciosamente).

- **`AbortSignal`**: `signal.throwIfAborted()` checado antes de cada
  tentativa de captcha, cada clique de paginação e cada download de
  documento. Também registrei `signal.addEventListener('abort', ...)`
  derrubando o browser como rede de segurança, pra qualquer espera do
  Playwright que não olhe pro signal não travar o worker indefinidamente
  se a lease for perdida no meio da execução.

- **Sem lock em arquivo / diff em JSON** — a versão POC original tinha
  isso porque não tinha banco. Aqui não existe nada disso: o
  `EprocCollector` só devolve o estado atual, exatamente como vocês
  descreveram que o `compareSnapshots` central já espera.

## Arquivos

- `src/index.ts` — `EprocCollector`, a classe que implementa `JudicialCollector`.
- `src/captcha.ts` — extração da imagem do captcha + resolução com retry.
- `src/ocr.ts` — cliente HTTP do serviço PaddleOCR compartilhado com o PACEC Contábil.
- `src/extraction.ts` — paginação de eventos, parsing da tabela, download de documentos.
- `src/errors.ts` — `JudicialCollectorError` (trocar pela classe real de vocês se já existir).
