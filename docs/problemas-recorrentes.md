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
