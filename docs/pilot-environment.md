# Ambiente local do piloto com WhatsApp real

> Para iniciar o piloto no dia a dia, localizar o painel e escolher o comando
> correto, use primeiro [COMECE_AQUI.md](COMECE_AQUI.md). O painel Docker do
> piloto fica em **http://localhost:8080**; a porta `3000` é interna.

Este documento registra o modelo operacional do primeiro piloto real do PACEC.
Ele serve como guia para operação humana e como contexto técnico para agentes
que precisem continuar a configuração.

## Objetivo e limites

O piloto local permite validar uma instância Uazapi real sem reutilizar o banco
de desenvolvimento e sem exigir Cloudflare R2 no primeiro teste.

O escopo inicial inclui:

- webhooks e mensagens de texto;
- criação de contatos, conversas e leads;
- envio de texto pelo worker;
- idempotência, status e fluxo comercial;
- painel web e autenticação com um proprietário exclusivo.

Anexos persistentes, homologação remota e produção ficam fora dessa primeira
rodada. Quando `STORAGE_PROVIDER=disabled`, mensagens de mídia podem conservar
a URL temporária do provedor, mas o PACEC não copia o arquivo para armazenamento
próprio.

## Topologia

```text
WhatsApp Business de teste
          |
        Uazapi
          |
          | webhook HTTPS por túnel
          v
127.0.0.1:PILOT_HTTP_PORT
          |
        Nginx
       /     \
     web     API ---- PostgreSQL pacec_pilot
              |
            worker
              |
          Uazapi API
```

O PostgreSQL do piloto é publicado apenas em `127.0.0.1`, por padrão na porta
`5442`. Isso permite ferramentas locais como Prisma Studio sem disponibilizar
o banco na rede local ou na Internet.

## Separação dos bancos

| Ambiente             | Banco           |        Porta padrão | Persistência            |
| -------------------- | --------------- | ------------------: | ----------------------- |
| Desenvolvimento      | `pacec`         |                5432 | volume Docker           |
| Testes automatizados | `pacec_test`    |                5433 | `tmpfs`                 |
| Piloto local         | `pacec_pilot`   |                5442 | volume Docker exclusivo |
| Staging remoto       | `pacec_staging` | somente rede Docker | volume exclusivo        |

`DATABASE_URL` e `TEST_DATABASE_URL` nunca devem apontar para o mesmo banco.
Os testes podem recriar o schema e apagar dados.

## Arquivos que definem o ambiente

- `docker-compose.yml`: desenvolvimento e stack local com provider mock;
- `docker-compose.pilot.yml`: overlay local com Uazapi real e R2 opcional;
- `deploy/docker-compose.staging.yml`: staging remoto, com Uazapi e R2
  obrigatórios;
- `.env`: valores locais e secrets, ignorados pelo Git e pelo Docker build;
- `.env.example`: nomes, defaults seguros e placeholders;
- `packages/database/prisma/pilot.ts`: provisionamento idempotente da
  organização e do proprietário reais.

O overlay do piloto deve sempre ser combinado com o arquivo-base e com o nome
de projeto `pacec-pilot`. O nome separa redes, containers e volumes dos
ambientes de desenvolvimento.

## Secrets necessários

Para mensagens de texto com Uazapi:

```dotenv
PILOT_POSTGRES_PASSWORD=
JWT_SECRET=
ENCRYPTION_KEY=

WHATSAPP_PROVIDER=uazapi
UAZAPI_BASE_URL=
UAZAPI_TOKEN=
UAZAPI_INSTANCE_ID=
UAZAPI_WEBHOOK_SECRET=

STORAGE_PROVIDER=disabled

ALLOW_PILOT_CONFIGURATION=true
PILOT_ORGANIZATION_NAME=
PILOT_ORGANIZATION_SLUG=
PILOT_OWNER_NAME=
PILOT_OWNER_EMAIL=
PILOT_OWNER_PASSWORD=
PILOT_TIMEZONE=America/Sao_Paulo
PILOT_UAZAPI_INSTANCE_ID=
PILOT_UAZAPI_TOKEN=
```

`PILOT_UAZAPI_INSTANCE_ID` deve ser igual a `UAZAPI_INSTANCE_ID`.
`PILOT_UAZAPI_TOKEN` deve ser o token da instância provisionada. O worker usa
essa credencial criptografada no banco e precisa receber a mesma
`ENCRYPTION_KEY`; `UAZAPI_TOKEN` global permanece como fallback durante a
transição e pode ser igual ao token piloto.

Use uma senha URL-safe em `PILOT_POSTGRES_PASSWORD`, porque o valor compõe uma
connection string. Segredos podem ser gerados localmente sem serviços externos:

```powershell
# JWT_SECRET ou UAZAPI_WEBHOOK_SECRET
bun -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"

# ENCRYPTION_KEY: exatamente 32 bytes em base64
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"

# PILOT_POSTGRES_PASSWORD
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Gere cada segredo separadamente. Não copie os resultados para documentação,
issues, commits ou conversas.

## R2 opcional

Para a primeira validação textual:

```dotenv
STORAGE_PROVIDER=disabled
```

Para validar imagens, PDFs, áudios e documentos com persistência própria:

```dotenv
STORAGE_PROVIDER=r2
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
```

Quando `STORAGE_PROVIDER=r2`, a API exige as quatro variáveis `R2_*` e falha
na inicialização se alguma estiver ausente. O staging remoto mantém R2
obrigatório.

## Inicialização

Antes de começar, copie `.env.example` para `.env`, preencha os secrets e use
um número WhatsApp Business exclusivo para testes.

Execute a partir da raiz:

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full build

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d postgres

powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-pilot-postgres.ps1

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm api bun run db:deploy

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm api bun run pilot:configure

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d
```

Após a inicialização, abra o painel em <http://localhost:8080>. O serviço web
escuta internamente na porta `3000`, mas somente o proxy `8080` é publicado no
host.

O backup local é criado em `backups/`, que está ignorado pelo Git, e recebe um
hash SHA-256. Copie o dump imediatamente para armazenamento criptografado fora
do computador. Um arquivo no mesmo disco não protege contra falha da máquina ou
reset do Docker Desktop.

Em uma atualização posterior, repita `build`, `up -d postgres`, backup,
`db:deploy` e `up -d`. Não execute `pilot:configure` novamente, a menos que a
intenção seja atualizar conscientemente o administrador, o token Uazapi e a
configuração padrão do piloto.

## Rotação da instância Uazapi de teste

Instâncias temporárias da Uazapi podem expirar e ser substituídas. Nesse caso,
o banco persistente continuará apontando corretamente para a instância anterior
até que uma rotação explícita seja executada.

Atualize no `.env`, sem espaços nas extremidades:

```dotenv
UAZAPI_INSTANCE_ID=<novo-id>
PILOT_UAZAPI_INSTANCE_ID=<novo-id>
UAZAPI_TOKEN=<novo-token>
PILOT_UAZAPI_TOKEN=<novo-token>
```

Faça a rotação completa com um único comando. Ele carrega explicitamente o
`.env`, impede divergência entre as variáveis duplicadas, faz backup, aplica
migrações pendentes, atualiza o token criptografado no banco, recria API/worker
e valida o provider:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\rotate-pilot-uazapi.ps1
```

Para diagnóstico ou execução manual, a sequência equivalente é:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-pilot-postgres.ps1

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm -e ALLOW_PILOT_UAZAPI_ROTATION=true api bun run --filter @pacec/database pilot:rotate-uazapi

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d --force-recreate api worker
```

O comando:

- exige correspondência entre as variáveis globais e as variáveis do piloto;
- desativa outras instâncias Uazapi ativas da organização;
- cria ou reativa a instância atual;
- criptografa e atualiza o token;
- não modifica administrador, serviços, leads ou conversas;
- não exclui a instância antiga.

Depois, configure o webhook da nova instância e valide uma mensagem. Não use
`pilot:configure` para uma simples rotação.

Depois do provisionamento, altere imediatamente:

```dotenv
ALLOW_PILOT_CONFIGURATION=false
```

O comando de provisionamento não configura o webhook na Uazapi, não conecta o
número e não envia mensagens.

## Acesso e Prisma

O painel fica em:

```text
http://localhost:8080
```

O banco do piloto fica disponível somente na máquina:

```text
postgresql://pacec_pilot:<senha>@localhost:5442/pacec_pilot?schema=public
```

Para validar o schema:

```powershell
bunx prisma validate --config packages/database/prisma.config.ts
```

Para usar Prisma Studio, defina temporariamente `DATABASE_URL` com a connection
string local do piloto e execute:

```powershell
bunx prisma studio --config packages/database/prisma.config.ts
```

Não salve a connection string do piloto em arquivos versionados nem no histórico
de comandos.

## Webhook público

### Teste sem risco de envio

O overlay do piloto mantém o worker em `mock` por padrão, mesmo que a API use
`WHATSAPP_PROVIDER=uazapi`. Nesse modo, a API recebe e processa webhooks reais,
mas respostas automáticas, mensagens manuais e follow-ups não chamam a Uazapi.
Os itens da outbox são concluídos com identificadores mock e não ficam pendentes
para disparo posterior.

Antes de cada teste, confirme a configuração efetiva:

```powershell
$pilotConfig = docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full config --format json | ConvertFrom-Json
$pilotConfig.services.worker.environment.WHATSAPP_PROVIDER
```

No serviço `worker`, `WHATSAPP_PROVIDER` deve ser `mock`. Não use
`PILOT_WORKER_WHATSAPP_PROVIDER=uazapi` enquanto estiver validando somente o
workflow do webhook.

O status da instância pode ser consultado sem enviar mensagem:

```powershell
bun run uazapi:status
```

Somente um resultado com `ready: true`, `instanceStatus: "connected"`,
`connected: true` e `loggedIn: true` confirma que a credencial e a sessão estão
prontas. A consulta não prova, sozinha, que o WhatsApp não aplicará uma limitação
em um envio futuro; por isso o modo mock continua obrigatório nos testes de
webhook.

### Teste controlado com envio real

Somente na etapa que exige entrega real, use no `.env` carregado pelo Compose:

```dotenv
PILOT_WORKER_WHATSAPP_PROVIDER=uazapi
```

Antes disso, confirme que:

1. o participante iniciou a conversa pelo próprio número ou possui opt-in com
   fonte e evidência registrados;
2. há uma mensagem recebida há menos de 24 horas;
3. `bun run uazapi:status` retorna `ready: true`;
4. **Configurações > Segurança do WhatsApp** mostra o circuito como `CLOSED`;
5. não existe outro ambiente ou processo usando a mesma instância.

O worker revalida consentimento, janela e circuito imediatamente antes da
chamada. Códigos `WHATSAPP_CONSENT_REQUIRED`,
`WHATSAPP_SERVICE_WINDOW_EXPIRED` ou `WHATSAPP_CIRCUIT_OPEN` significam que a
mensagem foi interrompida localmente e não chegou à Uazapi. Após o teste,
retorne o worker para `mock`.

Se um túnel HTTPS aponta para o proxy local, configure:

```text
https://<host-do-tunel>/api/webhooks/whatsapp/uazapi/<instance-id>/<segredo>
```

Se o túnel aponta diretamente para a API na porta 3001, remova `/api`.

O segredo continua fazendo parte da URL por exigência do contrato adotado. As
proteções locais são:

- a API substitui o último segmento por `[REDACTED]` em logs de sucesso e erro;
- o Nginx desativa access logs para a rota de webhook;
- o token da Uazapi nunca é enviado ao frontend.

O serviço de túnel, a terminação TLS e qualquer observabilidade externa também
devem ser configurados para não registrar a URL completa.

## Verificação e encerramento

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full ps

Invoke-RestMethod http://localhost:8080/api/ready
```

Para parar sem apagar o banco:

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full down
```

Não use `down --volumes` a menos que a remoção definitiva dos dados do piloto
tenha sido confirmada.

O comando acima preserva o volume
`pacec-pilot_pacec_pilot_postgres_data`. Não altere o argumento
`-p pacec-pilot` ou o nome do volume entre atualizações: isso criaria outro
banco vazio, embora o volume original ainda existisse.

## Invariantes de segurança para manutenção

1. Nunca executar `bun run db:seed` no piloto, staging ou produção.
2. Nunca versionar `.env`, tokens, connection strings ou dumps.
3. Nunca apontar testes automatizados para o banco do piloto.
4. Manter PostgreSQL limitado a `127.0.0.1` no piloto e sem porta publicada no
   staging.
5. Aplicar `safeRequestPath` a todo log que inclua caminhos HTTP.
6. Manter access logs desativados ou sanitizados para a rota secreta no proxy.
7. Rotacionar imediatamente qualquer segredo que tenha sido publicado.
8. Executar e confirmar backup antes de toda migração do piloto.
9. Nunca usar `down --volumes`, `docker volume rm`, `docker volume prune`,
   `docker system prune --volumes` ou reset do Docker Desktop no ambiente real.
10. Não alterar apenas `PILOT_POSTGRES_PASSWORD` em um volume existente. A senha
    deve ser modificada no PostgreSQL e na configuração da aplicação de forma
    coordenada.
