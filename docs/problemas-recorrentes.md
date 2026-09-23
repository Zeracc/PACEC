# Problemas recorrentes

> Leia antes de investigar qualquer sintoma no PACEC. Cada item traz **como
> confirmar** e **como resolver**, para não repetir diagnóstico já feito.
> Quando um problema se repetir, registre-o aqui, com a evidência que o
> identifica. Vale para pessoas e para agentes (Claude, Codex e outros).

Regra geral: **descarte configuração e ambiente antes de olhar código**
(guardrails, seção 4.6). A maior parte dos itens abaixo não é bug de código.

---

## 1. "A porta 3101/3102 está ocupada" / `EADDRINUSE`

**Sintoma:** `bun run dev:juridico` falha com
`Failed to start server. Is port 3101 in use?` ou
`listen EADDRINUSE: address already in use :::3102`. Nada aparece no Docker.

**Causa:** API (3101), painel (3102) e worker jurídico **não rodam em Docker**.
São processos do Windows (`bun.exe`, `node.exe`, `turbo.exe`) iniciados pelo
`bun run dev:juridico`. Um `dev:juridico` anterior continua vivo: janela de
terminal fechada sem `Ctrl+C`, execução iniciada pelo editor ou **por um agente
em segundo plano**. `docker ps` nunca vai mostrar isso.

**Como confirmar (PowerShell):**

```powershell
Get-NetTCPConnection -LocalPort 3101,3102 -State Listen |
  ForEach-Object {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"
    "porta $($_.LocalPort) PID $($_.OwningProcess) $($p.Name) iniciado $($p.CreationDate)"
  }
```

**Como resolver:**

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -like '*juridico*' -and $_.Name -in @('bun.exe','node.exe','turbo.exe') } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

**Como evitar:** encerre o stack com `Ctrl+C` na janela onde ele subiu. **Agente
nunca deve deixar `dev:juridico` rodando em segundo plano ao terminar uma
tarefa**: se subiu para validar, encerra ao final e avisa o responsável. Antes
de subir, confira se as portas já estão em uso.

Incidente: em 15/09/2026 um agente subiu o stack em segundo plano duas vezes e
deixou as portas ocupadas, fazendo o `dev:juridico` do responsável falhar.

---

## 2. Banco jurídico parado / worker morre sozinho

**Sintoma:** o painel não carrega dados, a API responde erro, ou o worker cai
com `terminating connection due to administrator command` seguido de
`Failed running 'src/main.ts'. Waiting for file changes before restarting...`.

**Causa:** o container `pacec-juridico-db` foi parado (Docker Desktop encerrado,
`docker stop`, reinício da máquina). Ele **não sobe com `bun run db:up`** —
está fora do `docker-compose.yml` (guardrails, seções 2.1 e 12).

**Como confirmar:**

```powershell
docker inspect pacec-juridico-db --format "rodando={{.State.Running}}"
docker logs --tail 20 pacec-juridico-db
```

**Como resolver:** `docker start pacec-juridico-db` e suba o stack de novo.

**Pendência conhecida:** o `pg.Pool` do `JudicialStore`
(`packages/judicial-store/src/index.ts`) não trata o evento `error`, então uma
queda de conexão derruba o processo do worker, que fica parado até alguém
salvar um arquivo. Correção pendente de decisão do responsável.

---

## 3. "Mudei o pacote e a API não mudou"

**Sintoma:** alteração em `packages/*` não aparece no comportamento da API
jurídica; o WhatsApp continua respondendo o texto antigo.

**Causa:** a API jurídica roda com `bun --watch`, que **não recarrega pacotes do
workspace** (o worker, com `node --watch`, recarrega).

**Como resolver:** parar e rodar de novo `bun run dev:juridico`. Confirme pela
hora de início do processo na porta 3101 que ele roda o código novo
(guardrails, seção 9).

---

## 4. "Mensagem/lead não chega" no WhatsApp

**Sintoma:** mensagem enviada ao número não gera lead, conversa nem resposta.

**Causa mais comum: configuração, não código.** Já aconteceu de o callback do
aplicativo Meta apontar para a rota do produto errado e de o túnel estar
desligado (guardrails, seção 11.1).

**Ordem de verificação (guardrails, seção 5.2):** túnel ativo e apontando para a
porta do produto certo → URL de callback no provedor → conexão ativa em
`WhatsAppInstance` **no banco do produto** → `judicial.inbound` → logs do
webhook.

---

## 5. Testes passam, mas a aplicação quebra ao subir

**Sintoma:** a bateria de testes passa e a API falha na inicialização real.

**Causa:** `node_modules` desatualizado. Já ocorreu de versões diferentes do
NestJS derrubarem a API depois de um `bun install` (guardrails, seção 11.1).

**Como evitar:** após mexer em dependências, rode `bun install` e valide com
inicialização real, não só com testes.

---

## 6. Senha esquecida do painel jurídico

**Sintoma:** ninguém entra no painel; não existe recuperação de senha na tela.

**Situação:** a senha é gravada apenas como hash (argon2) — **não é
recuperável**. Também não há troca de senha pelo painel: a tela Equipe altera
nome, papel e telefone, nada mais.

**Como resolver:** redefinir por script, com o hash gerado pelo
`PasswordService`, revogando as sessões ativas do usuário. A senha nova nunca
vai para o terminal, para o chat nem para o repositório: grave em arquivo local
fora do projeto e apague depois (guardrails, seção 5.1).

**Pendência conhecida:** não existe fluxo de troca de senha no produto.

---

## 7. Credenciais aparecendo em log ou URL

**Sintoma:** o log do painel mostra algo como
`GET /login?email=...&password=...`.

**Causa:** o formulário de login era enviado nativamente pelo navegador quando o
React ainda não havia hidratado (primeira carga em desenvolvimento, com o Next
compilando), e um formulário sem `method` vai por `GET`, levando a senha para a
URL, o histórico do navegador e o log do servidor.

**Situação:** corrigido com `method="post"` no formulário
(`apps/juridico-web/app/login/page.tsx`), que é a rede de proteção para o envio
antes da hidratação.

**Se acontecer de novo:** troque a senha exposta, limpe o histórico do navegador
e verifique se algum formulário novo com dados sensíveis está sem `method`.

---

## 8. Catálogo de serviços: "salvo, mas não muda nada"

**Sintoma:** salvar um serviço não altera o selo de WhatsApp da linha.

**Causa (corrigida em 16/09/2026):** a tela tinha dois controles — o Salvar
gravava os campos e um botão separado alternava o estado do WhatsApp. Cliques no
Salvar não mudavam o selo, e cliques repetidos no botão levavam o estado de ida
e volta.

**Situação:** hoje um único Salvar por linha grava também a caixa
**No WhatsApp**, com confirmação na tela e bloqueio de clique duplo.

**Como confirmar se uma alteração chegou ao servidor:** consulte a auditoria —
`SELECT action, before, after, "createdAt" FROM "AuditLog" WHERE action LIKE 'JUDICIAL_SERVICE%'`.
Se há registro, o problema está na tela, não na API.

---

## 9. Serviço não aparece no menu do WhatsApp

**Primeiro, olhe a seção "Prévia do WhatsApp"** na tela Catálogo: ela mostra o
menu, a lista de serviços e os horários exatamente como o cliente receberia,
sem enviar nada. Se o serviço não está lá, o problema é de configuração.

**Verifique, nesta ordem:**

1. O serviço está **ativo** no Catálogo.
2. O **horário de atendimento** está configurado em Configurações →
   Organização. Sem ele, não há horário para oferecer e a opção de agendamento
   não entra no menu.
3. O nome tem **no máximo 24 caracteres** — é o limite de título de lista da
   Meta. Nomes maiores são cortados no envio.
4. A API foi reiniciada depois da última alteração em `packages/*` (item 3).

## 10. Toda branch nova entra em conflito com a `main`

**Sintoma:** o PR acusa "This branch has conflicts that must be resolved" e os
arquivos em conflito são sempre os mesmos que a entrega anterior mexeu, mesmo
sem ninguém ter alterado nada na `main` depois.

**Como confirmar:** compare o patch do commit da branch com o da `main`:

```powershell
git log --oneline origin/main..HEAD   # o que só a branch tem
git log --oneline HEAD..origin/main   # o que só a main tem
diff (git show <commit-da-branch>) (git show <commit-da-main>)
```

Se os dois patches forem idênticos e só os hashes diferirem, é este caso.
Exemplo real: `94c3631` na branch e `9520965` na `main` (PR #13), mesma
alteração, hashes diferentes.

**Causa:** o merge do PR pelo GitHub com **"Squash and merge"** (ou "Rebase and
merge") cria um commit **novo** para a mesma alteração. O commit original
continua vivo nas branches locais que saíram dele. O Git não reconhece os dois
como a mesma coisa e reaplica a alteração por cima da alteração, o que conflita
linha a linha. Quanto mais entregas em cadeia (cada branch saindo da anterior),
mais isso se repete.

**Como resolver quando já aconteceu:** `git merge origin/main` na branch e, nos
arquivos em conflito, ficar com a versão da branch **depois de conferir** que
ela contém o que a `main` tem — em geral contém, porque a branch é a mesma
alteração com refinamentos posteriores. Confira linha a linha antes; não
resolva no escuro.

**Como evitar:** seguir o guardrails, seção 10 — merge local com
`git merge --no-ff` e `git push`, que preserva os hashes. Se o merge for feito
pelo GitHub, use **"Create a merge commit"**; nunca "Squash and merge" enquanto
houver branches locais saídas daquela.

---

## 11. Decorador do Nest quebra conforme o diretório de onde se roda

**Sintoma:** importar `@pacec/auth` (ou subir a API) morre com
`TypeError: undefined is not an object (evaluating
'Object.getOwnPropertyNames(target.prototype)')`, apontando para
`@nestjs/swagger/dist/decorators/helpers.js` e para
`packages/auth/src/auth.controller.ts`. O mesmo código funciona quando rodado
de outro diretório.

**Causa:** o Bun escolhe o `tsconfig.json` pelo diretório de trabalho. Os apps e
pacotes NestJS declaram `experimentalDecorators` nos próprios tsconfig, mas o
da **raiz** não declarava. Rodando da raiz — `bun test packages/...`, um script
avulso, ou `CMD ["bun", "apps/juridico-api/src/main.ts"]` num container —, o
Bun usava o tsconfig da raiz, compilava os decoradores no padrão TC39 e o
`@nestjs/swagger` recebia `undefined` no lugar da classe. Rodando de dentro do
app, pegava o tsconfig certo e funcionava.

Isso derrubou a API dentro do container em 18/09/2026, com o mesmo erro que
antes parecia "bug do Bun em teste".

**Correção aplicada:** `experimentalDecorators` e `emitDecoratorMetadata`
passaram a constar também no `tsconfig.json` da raiz, para o comportamento não
depender mais de onde o comando é executado.

**Como confirmar que voltou:** de dentro de um pacote que dependa de
`@pacec/auth`, `bun -e "await import('@pacec/auth')"`. Se falhar, confira se o
tsconfig mais próximo do diretório atual tem as duas flags.

---

## 12. `expect(...).rejects.toThrow()` pendura o `bun:test`

**Sintoma:** um teste fica pendurado até o timeout, sem imprimir nada. Parece
deadlock de banco ou pool de conexões esgotado.

**Causa:** o matcher `.rejects.toThrow()` do `bun:test` não conclui com as
exceções do Nest (`NotFoundException` e similares) em alguns arquivos. O código
sob teste está correto: chamado fora do runner, o mesmo método rejeita
normalmente com a mensagem esperada.

**Como confirmar:** antes de culpar o banco, rode
`docker exec <container> psql ... -c "SELECT pid,state,wait_event_type,query
FROM pg_stat_activity"`. Se não houver sessão bloqueada, o problema é o
matcher. Depois chame o método num script avulso (`bun arquivo.ts`) e veja se
ele rejeita.

**Como resolver:** use verificação explícita em vez do matcher — `try/await`,
`catch` conferindo a mensagem, e um `throw` se a chamada tiver sido concluída.
Ver `expectRejection` em `packages/crm/src/isolation.integration.test.ts`. A
mensagem de falha também fica melhor do que a do matcher.

---

## 13. `format:check` acusa dezenas de arquivos sem ninguém ter mexido

**Sintoma:** `bun run format:check` reprova 80+ arquivos, e o diff do Prettier
mostra o arquivo inteiro como alterado.

**Causa:** fim de linha. O repositório está com `core.autocrlf=true` e **não
tem `.gitattributes`**, então os arquivos ficam em CRLF no disco e o Prettier
espera LF. Não é código torto.

**Como confirmar:** `file <arquivo>` mostra `with CRLF line terminators`, e
`git config core.autocrlf` devolve `true`.

**O que não fazer:** rodar `bun run format` para "corrigir" — reescreve todos
os arquivos e polui o commit sem resolver a causa. O `bun run check` (que é o
que o `pre-push` executa) não inclui `format:check`, então isso não bloqueia
entrega.

**Resolvido em 21/09/2026**, com autorização do responsável: `.gitattributes`
com `* text=auto eol=lf` fixa LF em qualquer máquina, o que também evita
scripts quebrados no Linux da implantação (`/bin/sh^M: not found`). O conteúdo
versionado já era LF, então nada mudou no histórico.

Se aparecer de novo num clone antigo, converta só o fim de linha dos arquivos
da pasta, preservando o que não foi commitado. Não use `git checkout` nem
`bun run format`. Logo depois o `git status` lista como modificados arquivos
cujo `git diff` sai vazio: é o cache do índice, não uma alteração. Confira com
`git diff --quiet HEAD -- <arquivo>` e dê `git add` só nesses.

O `apps/juridico-web/next-env.d.ts` entrou no `.prettierignore`, como o do
`apps/web`: o Next.js o reescreve com aspas duplas a cada build.

## 14. Resposta digitada no painel do Jurídico fica "na fila" e não chega

**Sintoma:** a pessoa responde o cliente pela tela de Conversas, a mensagem
aparece no painel como enviada/na fila e o cliente não recebe nada. As
respostas automáticas (menu, consulta de processo, avisos) chegam normalmente.

**Causa:** `POST /conversations/:id/messages` (`@pacec/crm`) grava a mensagem
como `QUEUED` e põe um `WHATSAPP_SEND` na `OutboxMessage`, a fila do worker do
**Contábil**. O worker do Jurídico não consome essa fila (guardrails 3.3), e
nada mais no Jurídico transforma a mensagem em envio. Não é configuração nem
túnel: acontece mesmo com tudo certo. Detalhes e evidências na entrega 018.

**Como confirmar:**
`SELECT status, count(*) FROM "Message" WHERE direction='OUTBOUND' AND "createdByUserId" IS NOT NULL GROUP BY 1;`
com mensagens `QUEUED` que não mudam, e
`SELECT count(*) FROM "OutboxMessage" WHERE type='WHATSAPP_SEND';` crescendo.

**O que não fazer:** ligar o worker do Contábil ao banco do Jurídico para
"consumir a fila" — é exatamente o incidente do commit `23133f6` (guardrails
3.1).

**Resolvido em 22/09/2026** (entrega 019): a resposta do painel entra na
mesma fila das respostas automáticas, como entrega `PANEL_REPLY`, e o worker
do Jurídico a envia. Se o sintoma voltar, confira se há entrega para a
mensagem: `SELECT kind, status, failure_code FROM judicial.deliveries WHERE crm_message_id = '<id da mensagem>';`.
Sem linha, a gravação da entrega não aconteceu; com linha `PENDING` parada, o
worker não está rodando ou a conexão do escritório está inválida (procure
`JUDICIAL_DELIVERY_INSTANCE_FAILED` no log).

---

## 15. Consulta do eproc falha no captcha ("OCR indisponível")

**Sintoma:** processo com `tribunal='TJMG_1G_EPROC'` (ou `TJMG_AUTO`
despachado para o eproc) falha sempre, com erro de conexão ao PaddleOCR no log
do worker. Consultas do PJe e a varredura do DJEN continuam funcionando.

**Causa:** ninguém consome o `PADDLEOCR_API_URL`. Em desenvolvimento, quase
sempre é o container de OCR parado — ele é do `docker-compose.yml` da raiz,
está sob o perfil `ocr` e **não sobe** com `bun run db:up` nem com
`dev:juridico`, do mesmo jeito que o banco jurídico (item 2).

**Como confirmar:**

```bash
docker inspect pacec-ocr-1 --format "rodando={{.State.Running}}"
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8088/health   # 200
```

**Como resolver:** `docker start pacec-ocr-1`, ou
`docker compose --profile ocr up -d ocr` se o container não existir. O
`/health` responde `200` sem token; a rota `/v1/ocr` exige o
`PADDLEOCR_API_TOKEN`, que no desenvolvimento precisa ser **idêntico** ao do
`.env` da raiz, porque é o mesmo container atendendo os dois produtos.

**Na pilha em container é outro serviço.** Lá existe o `pacec-juridico-ocr`
próprio, sem porta publicada, e o Compose aponta o worker para
`http://juridico-ocr:8088`. Se o sintoma aparecer nela, olhe esse container, e
lembre que na primeira subida ele passa minutos baixando modelos antes de
responder (entrega 023).

## 16. `juridico:migrate` recusa rodar: "check constraint is violated by some row"

**Sintoma:** `bun run juridico:migrate` falha num banco que já roda há um
tempo, reclamando de um CHECK que ninguém acabou de escrever — e falha do
mesmo jeito **sem** a migration nova que se estava tentando aplicar.

**Causa:** as migrations do schema `judicial`
(`packages/judicial-store/migrations`) não têm tabela de controle: o
`migrate.ts` roda **todos** os arquivos, em ordem, a cada execução. Um
`ALTER TABLE ... ADD CONSTRAINT` num arquivo antigo é reaplicado contra os
dados de **hoje**. Se uma migration posterior ampliou a regra e o banco já tem
linhas da forma nova, a versão antiga do CHECK passa a recusar os próprios
dados do banco — e trava qualquer migration nova, inclusive em produção.

Aconteceu em 23/09/2026 com o `deliveries_kind_check`: a versão da migration
010 não conhece `PANEL_REPLY`, criado na entrega 019 (achado 11 da
homologação).

**Como confirmar:** o erro nomeia a constraint e a tabela. Compare a definição
em cada arquivo de migration com o que existe no banco:

```bash
docker exec pacec-juridico-db psql -U juridico -d pacec_juridico \
  -c "SELECT kind, count(*) FROM judicial.deliveries GROUP BY kind;"
grep -rn "ADD CONSTRAINT deliveries_kind_check" packages/judicial-store/migrations
```

**Como resolver e como evitar:** uma regra, **uma definição só**, no arquivo
mais novo. Os arquivos antigos ficam apenas com o
`DROP CONSTRAINT IF EXISTS`. A mesma cautela vale para qualquer coisa que
valide dados existentes (CHECK, `NOT NULL`, índice único): num diretório que
roda inteiro toda vez, um arquivo antigo não pode afirmar nada sobre o formato
dos dados atuais.
