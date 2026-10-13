# Runbook operacional canônico

Este é o único roteiro executável para iniciar, atualizar, diagnosticar e parar
o PACEC. Os demais documentos explicam arquitetura ou requisitos e devem apontar
para este arquivo, sem manter sequências alternativas de comandos.

Piloto e produção usam projetos Compose, bancos e formas de exposição
diferentes. Nunca adapte um comando de um ambiente para o outro.

## Escolha o modo antes de executar

| Objetivo                    | Projeto Compose    | Entrada pública                                        | Comando de rotina                   |
| --------------------------- | ------------------ | ------------------------------------------------------ | ----------------------------------- |
| Piloto somente local        | `pacec-pilot`      | nenhuma                                                | `start-pilot.ps1`                   |
| Piloto gratuito sem domínio | `pacec-pilot`      | Quick Tunnel aleatório para a aplicação completa       | `start-pilot-quick-tunnel.ps1`      |
| Piloto com domínio          | `pacec-pilot`      | Tunnel nomeado somente para webhook                    | `start-pilot.ps1 -WithTunnel`       |
| Produção                    | `pacec-production` | Tunnel nomeado: painel e webhook em entradas separadas | comandos Linux da seção de produção |

Não use `start-pilot.ps1 -WithTunnel` apenas porque possui um token. Um token
de Tunnel autentica o conector, mas não cria uma URL pública. Um hostname fixo
exige também:

1. domínio registrado e adicionado a uma zona Cloudflare;
2. nameservers do domínio apontando para os servidores autoritativos atribuídos
   pela Cloudflare e zona com status **Active**;
3. Tunnel nomeado;
4. **Published application** associando um hostname desse domínio ao serviço
   local.

Sem domínio, use o Quick Tunnel. Ele não usa o token do Tunnel nomeado e gera
outro hostname `trycloudflare.com` sempre que precisa criar um Tunnel novo.

## Portas e rotas sem ambiguidade

Os números abaixo são padrões, não valores fixos. Se alterar uma variável no
`.env`, os scripts, testes e a configuração da Cloudflare devem usar o mesmo
valor.

| Variável                       | Padrão | Finalidade                                    |
| ------------------------------ | -----: | --------------------------------------------- |
| `PILOT_HTTP_PORT`              | `8080` | painel, login, API e webhook do piloto        |
| `PILOT_WEBHOOK_HTTP_PORT`      | `8081` | entrada local que aceita somente o webhook    |
| `PILOT_POSTGRES_PORT`          | `5442` | acesso local opcional ao PostgreSQL do piloto |
| `PRODUCTION_HTTP_PORT`         | `8080` | aplicação completa de produção, em loopback   |
| `PRODUCTION_WEBHOOK_HTTP_PORT` | `8081` | webhook-only de produção, em loopback         |

O caminho muda apenas ao atravessar o Nginx:

| Ponto de acesso                               | Rota                                                |
| --------------------------------------------- | --------------------------------------------------- |
| URL pública ou porta do Nginx                 | `/api/webhooks/whatsapp/uazapi/:instanceId/:secret` |
| API chamada diretamente dentro da rede Docker | `/webhooks/whatsapp/uazapi/:instanceId/:secret`     |
| Readiness pela aplicação completa             | `/api/ready`                                        |
| API direta na porta interna `3001`            | `/ready`                                            |

A entrada webhook-only não publica `/api/ready`, `/login`, `/api/auth/login`,
painel ou qualquer outra API. Receber `404` nessas rotas é o resultado seguro
esperado, não uma falha de readiness.

## Pré-requisitos do piloto no Windows

- Windows PowerShell 5.1 ou PowerShell 7;
- Docker Desktop iniciado e Docker Engine respondendo;
- Docker Compose `2.24.4` ou superior, pois os overlays usam `!override`;
- `cloudflared` disponível no `PATH` para qualquer modo com Tunnel;
- `curl.exe` e `Resolve-DnsName` disponíveis para o Quick Tunnel;
- portas configuradas em `PILOT_HTTP_PORT`, `PILOT_WEBHOOK_HTTP_PORT` e
  `PILOT_POSTGRES_PORT` livres ou já pertencentes ao projeto `pacec-pilot`;
- arquivo `.env` na raiz do repositório.

Valide a instalação sem exibir segredos:

```powershell
docker info
docker compose version --short
cloudflared --version
Get-Command curl.exe
Get-Command Resolve-DnsName
```

`docker compose version --short` deve informar `2.24.4` ou versão posterior. O
próprio `start-pilot.ps1` interrompe antes de alterar a stack quando Docker não
está pronto ou a versão do Compose é incompatível.

Para verificar conflitos antes da primeira subida, substitua os valores pelos
configurados no `.env`:

```powershell
Get-NetTCPConnection -State Listen -LocalPort 8080,8081,5442 -ErrorAction SilentlyContinue
```

## Configuração mínima do `.env` do piloto

Parta de `.env.example`. Não copie os placeholders literalmente. Para subir a
API do piloto, configure ao menos:

```dotenv
PILOT_POSTGRES_PASSWORD=<senha-forte>
PILOT_POSTGRES_PORT=5442
PILOT_HTTP_PORT=8080
PILOT_WEBHOOK_HTTP_PORT=8081

JWT_SECRET=<segredo-aleatorio-com-32-ou-mais-caracteres>
ENCRYPTION_KEY=<base64-de-exatamente-32-bytes>

UAZAPI_BASE_URL=https://sua-instancia.uazapi.com
UAZAPI_TOKEN=<token-da-instancia>
UAZAPI_INSTANCE_ID=<id-externo-da-instancia>
UAZAPI_WEBHOOK_SECRET=<segredo-url-safe-com-16-ou-mais-caracteres>
UAZAPI_WEBHOOK_HMAC_SECRET=

PILOT_ORIGIN=http://localhost:8080
PILOT_PUBLIC_APP_URL=http://localhost:8080
PILOT_COOKIE_SECURE=false
PILOT_CSRF_ORIGIN_CHECK=false
PILOT_WORKER_WHATSAPP_PROVIDER=mock
```

Se `PILOT_HTTP_PORT` não for `8080`, altere também as duas origens locais para
essa porta. O Quick Tunnel aplica sua origem HTTPS dinamicamente à API; não
grave uma URL `trycloudflare.com` antiga no `.env`.

`PILOT_WORKER_WHATSAPP_PROVIDER=mock` permite receber e persistir webhooks sem
enviar respostas reais. Mude para `uazapi` somente depois de validar a
instância, consentimento, janela de atendimento e autorização de envio. O
Tunnel funciona nos dois modos.

Para o provisionamento inicial, preencha temporariamente:

```dotenv
ALLOW_PILOT_CONFIGURATION=true
PILOT_ORGANIZATION_NAME=<nome>
PILOT_ORGANIZATION_SLUG=<slug>
PILOT_OWNER_NAME=<nome>
PILOT_OWNER_EMAIL=<email>
PILOT_OWNER_PASSWORD=<senha-inicial-forte>
PILOT_TIMEZONE=America/Sao_Paulo
PILOT_UAZAPI_INSTANCE_ID=<mesmo-id-de-UAZAPI_INSTANCE_ID>
PILOT_UAZAPI_TOKEN=<mesmo-token-de-UAZAPI_TOKEN>
```

Não envie `.env`, token ou segredo em mensagens e não os versione.

## Primeira subida do piloto

Na raiz do repositório, execute uma única vez:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1 -Initialize
```

O script valida Docker e Compose, valida o overlay, inicia PostgreSQL e Redis,
constrói as imagens atuais, cria e verifica um backup, para os serviços de
aplicação, aplica migrações idempotentes, provisiona a organização no banco
`pacec-pilot`, sobe toda a stack e aguarda os health checks.

Esse comando conclui somente a primeira subida local. Depois que ele retornar
sucesso, execute no mesmo dia o comando público correspondente: Quick Tunnel
sem domínio ou `-WithTunnel` depois de configurar domínio e Published
application. Não combine `-Initialize` e `-WithTunnel`; mantenha
provisionamento e exposição como duas etapas verificáveis.

Não execute `bun run pilot:configure` diretamente no host: isso pode usar o
`DATABASE_URL` do ambiente de desenvolvimento e provisionar o banco errado.

Depois do sucesso:

1. altere `ALLOW_PILOT_CONFIGURATION=false`;
2. remova `PILOT_OWNER_PASSWORD` e `PILOT_UAZAPI_TOKEN` do `.env` e mantenha-os
   em um gerenciador de segredos;
3. preserve `UAZAPI_TOKEN`, pois a API e o worker ainda podem precisar dele;
4. não volte a usar `-Initialize` em uma subida rotineira, pois o provisionador
   redefine deliberadamente a senha e a configuração inicial.

Para tornar essa primeira execução pública sem domínio, execute depois o
comando diário do Quick Tunnel. Para hostname fixo, conclua primeiro a
configuração do Tunnel nomeado.

## Rotina diária sem domínio: Quick Tunnel

Execute:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot-quick-tunnel.ps1
```

Essa é a sequência automatizada:

1. consulta a Uazapi antes de alterar Tunnel ou webhook;
2. executa a rotina completa do Docker, inclusive build, backup e migrações;
3. preserva o Quick Tunnel anterior enquanto prepara o novo;
4. descobre os servidores DNS autoritativos de `trycloudflare.com`;
5. cria o Tunnel e aguarda URL e conexão registrada;
6. consulta o hostname diretamente nos DNS autoritativos, evitando que o cache
   DNS negativo do Windows transforme propagação normal em falha permanente;
7. valida HTTPS com o endereço autoritativo antes de depender do DNS local;
8. aplica a origem pública dinâmica a CORS, cookies e links gerados pela API e
   pelo worker de lembretes;
9. valida novamente por resolução normal, como navegador e Uazapi usarão;
10. atualiza `POST /webhook` e confirma por `GET /webhook` que a Uazapi gravou
    exatamente a nova URL;
11. somente após sucesso encerra o processo anterior pertencente ao PACEC.

O resultado válido contém `PACEC pilot is publicly ready`, a URL do painel,
`/api/ready (HTTP 200 verified)`, confirmação do webhook e o PID do Tunnel.

A origem atual fica em `.runtime/pilot-public-origin.txt`. PID, caminhos dos
logs e estado da confirmação ficam em
`.runtime/cloudflared-quick-state.json` depois de sucesso. Se a URL foi mantida
para diagnóstico, o estado fica em
`.runtime/cloudflared-quick-pending-state.json`. Os logs têm um identificador
único por tentativa; use os caminhos registrados nesses arquivos, em vez de
procurar um nome de log fixo. Esses arquivos registram a origem, mas não o
segredo da rota do webhook.

Limites deste modo:

- não exige domínio, zona DNS ou token de Tunnel nomeado;
- a URL é aleatória e pode mudar após reinício;
- não possui garantia de disponibilidade ou SLA da Cloudflare;
- publica temporariamente toda a porta da aplicação, incluindo painel, login e
  APIs, e não somente o webhook;
- deve ser usado apenas em teste controlado, com credenciais fortes e dados
  fictícios ou expressamente autorizados;
- precisa ser executado novamente após reiniciar Windows, Docker ou
  `cloudflared`.

## Tunnel nomeado do piloto: configuração única

Use este modo somente depois de possuir um domínio na Cloudflare.

### 1. Confirmar DNS autoritativo

No registrador do domínio, configure exatamente os nameservers atribuídos pela
Cloudflare. Aguarde a zona aparecer como **Active** e confirme por um resolvedor
externo:

```powershell
Resolve-DnsName seudominio.com -Type NS -Server 1.1.1.1 -DnsOnly
```

O resultado precisa corresponder aos nameservers exibidos na zona Cloudflare.
Criar Tunnel ou token antes disso não torna o hostname público.

### 2. Criar Tunnel e Published application

No Cloudflare Zero Trust:

1. crie um Tunnel gerenciado remotamente para o piloto;
2. crie a Published application `hooks.seudominio.com`;
3. aponte o serviço para a porta webhook-only, usando o valor real do `.env`:

   ```text
   http://localhost:8081
   ```

4. não aponte esse hostname para a porta da aplicação completa `8080`;
5. não proteja o hostname de webhook com Access, pois a Uazapi não realiza o
   login interativo;
6. salve somente o token em
   `.secrets/pilot-cloudflare-tunnel.token`. Não copie o comando inteiro.

Referências oficiais: [Published applications](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/)
e [Tunnel tokens](https://developers.cloudflare.com/tunnel/advanced/tunnel-tokens/).

Configure:

```dotenv
PILOT_WEBHOOK_ORIGIN=https://hooks.seudominio.com
PILOT_CLOUDFLARE_TUNNEL_TOKEN_FILE=.secrets/pilot-cloudflare-tunnel.token
```

O painel continua local em `PILOT_ORIGIN`; o hostname `hooks` publica somente o
webhook. Cadastre uma vez na Uazapi:

```text
https://hooks.seudominio.com/api/webhooks/whatsapp/uazapi/<INSTANCE_ID>/<UAZAPI_WEBHOOK_SECRET>
```

### 3. Subida diária com domínio

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1 -WithTunnel
```

O script valida primeiro a aplicação local e a entrada webhook-only. Depois
inicia o conector e só termina com sucesso quando o hostname público responde
`404` com o marcador `X-PACEC-Edge: webhook-only`. Não espere `200` em
`/api/ready` pelo hostname `hooks`: readiness não é publicada nessa entrada.

Valide as negativas sem usar o segredo real:

```powershell
$origin = 'https://hooks.seudominio.com'
curl.exe -i "$origin/"
curl.exe -i "$origin/login"
curl.exe -i -X POST "$origin/api/auth/login"
curl.exe -i "$origin/api/ready"
curl.exe -i "$origin/api/webhooks/whatsapp/uazapi/test/test"
```

As quatro primeiras devem responder `404`; a última usa método `GET` e deve ser
bloqueada com `403`. A resposta deve incluir
`X-PACEC-Edge: webhook-only`. O teste positivo é uma entrega `POST` válida da
Uazapi, que deve receber `202` e aparecer uma única vez no PACEC.

## Subida somente local

Sem webhook público:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1
```

Abra a porta informada pelo script. Com o padrão, é
<http://localhost:8080>. A porta `3000` é interna ao Docker.

## Depois de atualizar o código

Após `git pull` ou alteração de código, execute o mesmo comando correspondente
ao modo escolhido. Por padrão, os scripts:

1. reutilizam o cache Docker, mas recompilam as imagens atuais;
2. criam e validam backup antes da migração;
3. aplicam migrações com `migrate deploy`;
4. recriam ou atualizam os serviços e aguardam health checks;
5. no modo Quick, criam e confirmam a nova URL antes de retirar a anterior.

Não use `-SkipBuild` depois de mudar código. `-SkipBackup` só é aceitável para
um banco comprovadamente descartável e com decisão consciente; ele não é a
rotina operacional.

## Backup do piloto

Toda execução normal cria antes das migrações:

```text
backups/pacec-pilot-<timestamp-UTC>.dump
```

O script executa `pg_restore --list`, confirma que o arquivo não está vazio e
imprime seu SHA-256. Para criar outro backup manual:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-pilot-postgres.ps1
```

Esse dump local não é criptografado. Para qualquer dado pessoal ou credencial
real, copie-o imediatamente para armazenamento criptografado fora do computador
e aplique retenção aprovada. Volume Docker e hash não substituem uma cópia
externa. Teste restauração em um banco descartável separado antes de confiar no
backup.

## Parada segura do piloto

Execute o comando canônico:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-pilot.ps1
```

O script aceita encerrar somente processos `cloudflared` comprovadamente
pertencentes ao PACEC: ele cruza o arquivo de estado, PID file, tipo de Tunnel,
projeto e linha de comando. Quick Tunnels pendentes e o Tunnel nomeado também
são tratados. Processos sem essa prova não são tocados. Em seguida, o script
executa `docker compose stop` no projeto exato `pacec-pilot`.

Não use `down --volumes`, `docker volume prune`, `docker system prune --volumes`
ou `db:reset`. Containers, volumes, banco e backups permanecem preservados. A
URL Quick cadastrada na Uazapi ficará offline até a próxima execução, quando
será substituída automaticamente.

## Diagnóstico em camadas

Leia a primeira camada que falhar; não recrie banco quando a falha é pública.

### 1. Docker e aplicação local

Leia as portas efetivas do `.env` e consulte a stack correta:

```powershell
function Read-EnvOrDefault([string]$name, [string]$default) {
  $line = Get-Content .env | Where-Object { $_ -match "^$([regex]::Escape($name))=" } | Select-Object -Last 1
  if (-not $line) { return $default }
  return ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
}
$panelPort = Read-EnvOrDefault 'PILOT_HTTP_PORT' '8080'
$webhookPort = Read-EnvOrDefault 'PILOT_WEBHOOK_HTTP_PORT' '8081'

docker compose --env-file .env -p pacec-pilot `
  -f docker-compose.yml `
  -f docker-compose.pilot.yml `
  --profile full --profile ocr ps

curl.exe --fail "http://127.0.0.1:$panelPort/api/ready"
curl.exe -i "http://127.0.0.1:$webhookPort/"
```

O primeiro comando HTTP deve retornar `status: ready`. A raiz webhook-only deve
retornar `404` com `X-PACEC-Edge: webhook-only`. Se falhar aqui, inspecione:

```powershell
docker compose --env-file .env -p pacec-pilot `
  -f docker-compose.yml `
  -f docker-compose.pilot.yml `
  --profile full --profile ocr logs --tail 200 postgres redis api worker web proxy
```

Para diagnosticar OCR sem exibir o documento ou o texto reconhecido:

```powershell
docker exec pacec-pilot-ocr-1 python -c "import json,urllib.request; print(json.load(urllib.request.urlopen('http://127.0.0.1:8088/health')))"
docker logs --since 30m pacec-pilot-worker-1 2>&1 | Select-String 'ocr.document'
docker logs --since 30m pacec-pilot-ocr-1 2>&1 | Select-String 'ocr.request'
```

Durante uma inferência normal, `/health` permanece `status: ok`, com `active: 1`.
`queued` maior que zero indica outro documento aguardando a inferência atual.
`PADDLEOCR_TIMEOUT` significa que o limite do worker foi ultrapassado;
`PADDLEOCR_UNAVAILABLE` indica falha de conexão. Não trate as mensagens internas
`ReduceMeanCheckIfOneDNNSupport` como loop: confirme pelos eventos estruturados,
pela duração e pelos contadores. Depois de corrigir a causa, use
**Reprocessar OCR** no detalhe do processo; reiniciar containers sozinho não
retira um job de `DEAD_LETTER`.

### 2. Quick Tunnel

Leia o estado da última tentativa:

```powershell
Get-Content .runtime/cloudflared-quick-state.json -Raw
if (Test-Path .runtime/cloudflared-quick-pending-state.json) {
  Get-Content .runtime/cloudflared-quick-pending-state.json -Raw
}
Get-Content .runtime/pilot-public-origin.txt
```

Use os caminhos `stderrLog` e `stdoutLog` dos JSON. A ordem esperada é: URL
criada, conexão registrada, hostname publicado pelo DNS autoritativo, HTTPS
direto válido, HTTPS por DNS normal válido e webhook confirmado. Interpretação:

- sem URL: falha na criação do Quick Tunnel;
- URL sem `Registered tunnel connection`: conector não alcançou a Cloudflare;
- conexão registrada sem DNS autoritativo: publicação do hostname atrasou;
- HTTPS direto funciona, mas acesso normal não: cache ou resolvedor DNS local;
- URL pública funciona, mas webhook não confirma: credencial ou contrato Uazapi;
- o script tenta até três Tunnels e preserva o anterior enquanto prepara o
  substituto; não copie manualmente uma URL de tentativa que foi encerrada.

### 3. Tunnel nomeado

Confirme, nesta ordem:

1. `Resolve-DnsName hooks.seudominio.com -Server 1.1.1.1` resolve;
2. o Tunnel aparece conectado no painel Cloudflare;
3. a Published application aponta para
   `http://localhost:<PILOT_WEBHOOK_HTTP_PORT>`;
4. `curl.exe -i https://hooks.seudominio.com/` retorna `404` e o marcador de
   webhook-only;
5. painel e login também retornam `404` nesse hostname;
6. a URL cadastrada na Uazapi começa com `/api/webhooks/`.

Os logs ficam em `.runtime/cloudflared-named.err.log` e
`.runtime/cloudflared-named.out.log`.

## Produção: sequência separada

Produção roda em uma VM Linux, usa `pacec-production` e nunca usa Quick Tunnel,
`docker-compose.pilot.yml` ou scripts PowerShell do piloto. O `cloudflared` deve
ser um serviço do sistema. O painel e o webhook têm origens locais diferentes:

```text
app.seudominio.com   -> http://localhost:8080 -> aplicação completa + Access/MFA
hooks.seudominio.com -> http://localhost:8081 -> somente POST do webhook
```

Antes de uma atualização:

```bash
sudo systemctl is-active cloudflared
sh ./scripts/validate-production.sh

docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr up -d postgres

sh ./scripts/backup-production-postgres.sh

docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr run --rm api bun run db:deploy

docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr up -d --build --wait
```

Valide a aplicação e as negativas do hostname de webhook:

```bash
curl --fail http://127.0.0.1:8080/api/ready
curl --fail https://app.seudominio.com/api/ready
curl -i https://hooks.seudominio.com/
curl -i https://hooks.seudominio.com/login
curl -i -X POST https://hooks.seudominio.com/api/auth/login
curl -i https://hooks.seudominio.com/api/ready
curl -i https://hooks.seudominio.com/api/webhooks/whatsapp/uazapi/test/test
```

No hostname `hooks`, as quatro rotas não-webhook devem retornar `404`, o `GET`
na rota de webhook deve retornar `403`, e todas devem carregar
`X-PACEC-Edge: webhook-only`. A primeira implantação, secrets, restauração e
hardening estão detalhados no [guia de produção](production.md), sem substituir
esta ordem operacional.

---

## PACEC Jurídico: pilha própria

### Desenvolvimento local jurídico em clone novo

Este roteiro é para um banco local **novo, vazio e descartável**, sem dados de
clientes. O Contábil continua usando seu próprio banco e `.env`.

1. Instale dependências na raiz com `bun install --frozen-lockfile`.
2. Copie `examples/juridico/environment.example` para `.env.juridico`
   (`Copy-Item` no PowerShell ou `cp` no Linux/macOS).
3. Escolha uma senha local para o banco. Use essa senha nas duas URLs jurídicas,
   com host `127.0.0.1`, porta `5544`, usuário `juridico` e banco `pacec_juridico`.
   Codifique caracteres reservados da senha nas URLs. Não reutilize segredos
   do Contábil.
4. Configure `JURIDICO_JWT_SECRET` (32+ caracteres), `ENCRYPTION_KEY` (32 bytes
   em base64), `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` (16+ caracteres)
   com valores aleatórios próprios. Gere um valor por execução:

   ```bash
   bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

5. Defina `JURIDICO_OFFICE_NAME`, `JURIDICO_ADMIN_EMAIL` e
   `JURIDICO_ADMIN_PASSWORD`. Para avaliar somente o painel, mantenha
   `JURIDICO_ENABLE_WHATSAPP=false`, `JURIDICO_ENABLE_TJMG=false`,
   `JURIDICO_ENABLE_EPROC=false`, `JURIDICO_ENABLE_DJEN=false` e
   `NODE_ENV=development`.

Confira se o container já existe (`docker ps -a`) e se a porta 5544 está livre.
Se já houver banco, não o recrie nem execute bootstrap: siga o roteiro de banco
existente no [runtime jurídico](juridico-runtime.md). Para criar o container
avulso local pela primeira vez:

```bash
docker run -d --name pacec-juridico-db -e POSTGRES_USER=juridico -e POSTGRES_PASSWORD=SUA_SENHA_LOCAL -e POSTGRES_DB=pacec_juridico -p 127.0.0.1:5544:5432 -v pacec_juridico_data:/var/lib/postgresql/data postgres:17-alpine
docker exec pacec-juridico-db pg_isready -U juridico -d pacec_juridico
```

Substitua `SUA_SENHA_LOCAL` pela senha escolhida, exclusivamente local. Espere
o banco aceitar conexões. Confirme o alvo `127.0.0.1:5544/pacec_juridico` exibido
pelos scripts; migrations em banco com dados exigem backup verificado.

```bash
bun run juridico:db:deploy
bun run juridico:migrate
bun run juridico:bootstrap
bun --env-file=.env.juridico run turbo dev --filter=@pacec/juridico-api --filter=@pacec/juridico-web
```

Abra <http://localhost:3102> e entre com o administrador configurado.
O bootstrap é exclusivo para banco vazio e não deve ser repetido.
Com coletores desativados, o painel pode ser explorado sem consultar tribunais
ou enviar WhatsApp; consultas reais não são simuladas por esse roteiro.
O comando acima inicia somente API e painel: o worker recusa iniciar com
`JURIDICO_ENABLE_TJMG=false`. Para a pilha completa, instale Node.js 24,
habilite `JURIDICO_ENABLE_TJMG=true` em homologação, instale Chromium
com `bunx playwright install chromium`, configure OCR quando necessário e
execute `bun run dev:juridico`, seguindo o runtime jurídico.

Ao terminar: `Ctrl+C` no terminal e `docker stop pacec-juridico-db`.
Para retomar: `docker start pacec-juridico-db` e o mesmo comando de API/painel.
Use perfis de navegador distintos para evitar conflito de cookies locais.

O Jurídico **não** usa nenhuma das sequências acima. Ele tem arquivo Compose,
imagens, entradas e portas próprios, porque banco, domínio, instância WhatsApp
e segredos são separados (guardrails 3.1). Nunca combine
`docker-compose.juridico.yml` com o `docker-compose.yml` do Contábil.

| Entrada | Porta local | Serve                        | Cloudflare Access |
| ------- | ----------- | ---------------------------- | ----------------- |
| painel  | 8090        | painel + API na mesma origem | MFA               |
| webhook | 8091        | somente webhook              | desabilitado      |

O painel e a API ficam na **mesma origem** porque é o navegador do usuário que
chama a API (`apps/juridico-web/src/lib/api.ts`). Isso evita cookie entre sites
e mantém o CORS trivial.

### Variáveis obrigatórias

Duas variáveis existem só para a pilha e entram **no próprio `.env.juridico`**
(o bloco final de `examples/juridico/environment.example`):

```bash
JURIDICO_POSTGRES_PASSWORD=<senha gerada na própria máquina>
JURIDICO_PUBLIC_URL=https://juridico.seudominio.com
```

Elas são lidas pela interpolação `${...}` do Compose, que por padrão vem do
`.env` da raiz — o do **Contábil**. Por isso a subida abaixo passa
`--env-file .env.juridico`: sem ele, ou a pilha não sobe, ou sobe com valor de
outro produto (guardrails 3.1).

`JURIDICO_PUBLIC_URL` é usada em dois lugares: como `JURIDICO_WEB_ORIGIN` da
API e, com o sufixo `/api`, embutida no build do painel. **Trocar o domínio
exige reconstruir a imagem do painel** — não basta reiniciar.

### Subida

```bash
docker compose --env-file .env.juridico -p pacec-juridico \
  -f docker-compose.juridico.yml up -d --build
```

Depois aplique as migrações apontando para o banco da pilha, nunca para o banco
contábil, e faça backup antes se já houver dados
(`scripts/backup-juridico-postgres.ps1`).

### OCR: local reaproveita, pilha tem o seu

O PaddleOCR resolve o captcha do eproc e lê documento que não vem como HTML de
texto. Onde ele está muda conforme o modo de execução, e confundir os dois
quebra só o eproc — as consultas do PJe e a varredura do DJEN seguem normais:

| Modo                              | Container                               | `PADDLEOCR_API_URL`        |
| --------------------------------- | --------------------------------------- | -------------------------- |
| Desenvolvimento (`dev:juridico`)  | o do Contábil, publicado na 8088        | `http://localhost:8088`    |
| Pilha (`docker-compose.juridico`) | `pacec-juridico-ocr`, sem porta no host | `http://juridico-ocr:8088` |

No desenvolvimento, suba o container compartilhado antes de exercitar o eproc:

```bash
docker compose --profile ocr up -d ocr   # ou: docker start pacec-ocr-1
```

Na pilha o Compose sobrescreve a URL sozinho; não mexa no `.env.juridico` por
causa disso. Na **primeira** subida o container baixa centenas de MB de
modelos e leva minutos até responder — por isso o healthcheck tem carência de
10 minutos e o worker depende dele apenas por `service_started`. O volume
`juridico_ocr_models` guarda os modelos: apagá-lo faz baixar tudo de novo.

### Validação das negativas do hostname de webhook

```bash
curl -i http://127.0.0.1:8091/
curl -i http://127.0.0.1:8091/login
curl -i http://127.0.0.1:8091/api/auth/login
curl -i http://127.0.0.1:8091/api/webhooks/juridico/uazapi/test/test
```

As três primeiras devem retornar `404`; a quarta, com `GET`, deve retornar
`403` (só `POST` é aceito). Todas carregam `X-PACEC-Edge: webhook-only`.

### O que continua bloqueado

As imagens da API e do worker **não** definem `NODE_ENV=production`, e o
Compose força `NODE_ENV=staging` (um dos três valores aceitos pelo schema de
ambiente; este texto dizia `homologacao`, que não existe). As guardas de
`apps/juridico-api/src/main.ts` e `apps/juridico-worker/src/main.ts` seguem
ativas até a homologação terminar (guardrails 3.3). A pilha sobe e funciona
assim; destravar é decisão separada e por escrito.

### Backup automático

O backup sob demanda é `scripts/backup-juridico-postgres.ps1`. Para virar
rotina diária nesta máquina:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\schedule-juridico-backup.ps1
```

Registra uma tarefa às 03:00, com a verificação de restauração ligada e
`-KeepDays 30` (dumps mais antigos são apagados **depois** do novo estar
verificado; o filtro alcança só `pacec-juridico-*.dump`). `-At`, `-KeepDays` e
`-TaskName` mudam isso; `-Remove` desfaz. Confirme a primeira execução:

```powershell
Start-ScheduledTask -TaskName 'PACEC Juridico Backup'
Get-ScheduledTaskInfo -TaskName 'PACEC Juridico Backup'
```

Duas armadilhas desta rotina em computador pessoal:

- **Máquina desligada ou Docker parado = nenhum backup naquele dia**, e nada
  avisa. `StartWhenAvailable` recupera o dia seguinte, não o dia perdido.
- O container `pacec-juridico-db` **não tem política de restart**. Toda vez que
  o Docker Desktop reinicia, ele fica parado e o backup falha com
  "Container pacec-juridico-db is not running". Em implantação, a pilha do
  Compose resolve isso com `restart: unless-stopped`.

Numa VM Linux não use este script. O equivalente em cron, com a mesma lógica de
dump verificado, roda a partir da pilha do Compose:

```cron
0 3 * * * cd /opt/pacec && docker compose -p pacec-juridico -f docker-compose.juridico.yml exec -T juridico-db pg_dump --username=juridico --dbname=pacec_juridico --format=custom --no-owner --no-acl > /var/backups/pacec-juridico-$(date -u +\%Y\%m\%dT\%H\%M\%SZ).dump
```

Essa linha **não verifica a restauração**. Antes de usá-la com dados reais,
porte a comparação de contagem de linhas do script PowerShell — um dump que não
restaura não é backup.

Os dumps guardam os mesmos dados pessoais do banco: copie para local
criptografado fora da máquina e respeite a retenção
(`docs/juridico-runtime.md`).

### Banco: pilha nova x container local

O Compose cria o próprio PostgreSQL (`pacec-juridico-compose-db`, volume
`juridico_postgres_data`, porta local 5546). O container avulso
`pacec-juridico-db` (porta 5544), usado no desenvolvimento, continua existindo
e **não** é adotado automaticamente. O banco demo das gravações
(`pacec-juridico-demo-db`, porta 5545, entrega 013) também. Os três coexistem
sem disputa de porta.

Para migrar os dados do avulso para a pilha: backup verificado com
`scripts/backup-juridico-postgres.ps1`, subida da pilha, `pg_restore` do dump no
banco novo e conferência das contagens antes de desligar o antigo.
