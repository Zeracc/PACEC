# Produção: infraestrutura e ativação

Este guia descreve a arquitetura e a preparação de produção para uma máquina
24/7, depois da homologação comercial.

> Este documento descreve arquitetura, contratação e primeira implantação na
> VM. A ordem executável de subida, atualização, backup, validação e parada é o
> [runbook operacional canônico](operations-runbook.md). Não use o overlay de
> produção para testar o piloto no Windows.

## Resposta direta: preciso pagar uma VM agora?

**Não para testar.** Docker Desktop executa no computador local os mesmos
containers de PostgreSQL, Redis, API, worker, painel, OCR, ClamAV e Nginx. Um
Cloudflare Tunnel gratuito fornece HTTPS público para o navegador e para a
Uazapi alcançarem esse Nginx local.

**Sim apenas quando houver operação real 24/7.** Nesse momento o computador
pessoal deve ser substituído por uma VPS/VM sempre ligada. A VM muda o local
onde o Docker roda; ela não muda o aplicativo nem substitui R2, Uazapi ou DNS.

| Objetivo                               | Onde o Docker roda | URL pública     | Custo de VM |
| -------------------------------------- | ------------------ | --------------- | ----------- |
| Desenvolvimento sem integração externa | computador local   | `localhost`     | zero        |
| Piloto com integração externa          | computador local   | Tunnel gratuito | zero        |
| Clientes e disponibilidade 24/7        | VPS/VM x86-64      | Tunnel nomeado  | pago        |

Cloudflare Tunnel não é uma VM, hospedagem ou banco de dados. É o conector que
roda na VM e abre uma conexão de saída até a Cloudflare. A Cloudflare recebe o
HTTPS público e encaminha pelo túnel para duas entradas em loopback, sem
publicar as portas 80, 443, 8080 ou 8081 da VM.

```text
Usuário -> https://app.seu-dominio.com   -> Tunnel -> 127.0.0.1:8080
                                                     -> painel e API

Uazapi  -> https://hooks.seu-dominio.com -> Tunnel -> 127.0.0.1:8081
                                                     -> somente webhook
```

O endereço `https://sua-instancia.uazapi.com` é o servidor WhatsApp da Uazapi. Ele não
substitui o domínio público do PACEC.

## O que cada produto da Cloudflare faz

Ter um produto Cloudflare configurado não configura automaticamente os outros:

| Produto     | Função no PACEC                                         | Hospeda o aplicativo? |
| ----------- | ------------------------------------------------------- | --------------------- |
| DNS/domínio | associa `teste.seudominio.com` a uma entrada Cloudflare | não                   |
| R2          | guarda documentos como objetos                          | não                   |
| Tunnel      | transporta HTTPS até entradas locais controladas        | não                   |
| Access      | adiciona uma barreira de identidade/MFA antes do painel | não                   |
| WAF         | filtra requisições maliciosas na borda                  | não                   |

O PostgreSQL do PACEC também não está no R2: no teste ele fica em um volume
Docker local. R2 armazena arquivos enviados; PostgreSQL armazena usuários,
configurações, conversas e metadados.

O domínio sozinho apenas cria um nome. Sem Tunnel, reverse proxy público ou
porta aberta no roteador, esse nome não tem caminho até o Docker no computador.
O Tunnel é esse caminho e evita abrir portas residenciais.

## Teste local sem VM

Não use `deploy/docker-compose.production.yml`, `PRODUCTION_ORIGIN` ou os
comandos Linux desta página no computador do piloto. Há dois fluxos suportados
no Windows:

- sem domínio: Quick Tunnel aleatório que publica temporariamente a aplicação
  completa e atualiza o webhook automaticamente;
- com domínio: Tunnel nomeado que publica somente a entrada webhook-only.

Pré-requisitos, primeira execução com `-Initialize`, DNS autoritativo, portas
configuráveis, comandos diários e diagnóstico estão no
[runbook operacional](operations-runbook.md). Um token de Tunnel sozinho não
fornece hostname: a URL fixa depende de domínio ativo na Cloudflare e Published
application.

## O que contratar ou possuir

1. Uma VPS/VM Linux x86-64 dedicada ao PACEC. Para teste controlado, o mínimo é
   Ubuntu 24.04 LTS, 2 vCPU, 8 GB de RAM e 80 GB de SSD. Para o primeiro cliente,
   use 4 vCPU e 16 GB de RAM. OCR e ClamAV são os maiores consumidores.
2. Um domínio próprio com DNS administrado pela Cloudflare, por exemplo
   `seudominio.com`.
3. Cloudflare Tunnel e, para o painel, Cloudflare Access.
4. Um bucket privado R2 para documentos e outro bucket/prefixo com credencial
   separada para backups.
5. A instância paga da Uazapi e um canal privado de alertas no Discord.

Não use Docker Desktop, notebook pessoal ou a instância `free.uazapi.com` como
produção. Uma máquina física dedicada também funcionaria, mas a VPS simplifica
energia, conectividade, IP e recuperação.

Não use atualmente uma VM ARM/Ampere: a imagem `clamav/clamav:1.4` do Compose
não publica variante ARM64, e o PaddlePaddle desta entrega não foi homologado
nessa arquitetura. A Oracle Ampere A1 gratuita exigiria trocar ou reconstruir
componentes de segurança/OCR e deixaria de representar a produção validada.

## Domínios recomendados

Crie dois hostnames no mesmo Tunnel:

| Hostname                | Serviço local           | Finalidade                     | Cloudflare Access        |
| ----------------------- | ----------------------- | ------------------------------ | ------------------------ |
| `app.seu-dominio.com`   | `http://localhost:8080` | painel, API e páginas públicas | MFA com exceções de rota |
| `hooks.seu-dominio.com` | `http://localhost:8081` | somente webhook Uazapi         | desabilitado             |

Os hostnames não podem apontar para o mesmo serviço. A entrada `8080` contém a
aplicação completa; a entrada `8081` aceita somente `POST` em
`/api/webhooks/whatsapp/uazapi/...` e responde `404` para painel, login,
readiness e demais APIs. Essa separação impede que desabilitar Access em
`hooks` publique também a tela de login.

O hostname `hooks` continua protegido pelo segredo longo na URL, rate limit,
WAF e ausência de logs de acesso nessa rota. Não aplique uma política Access
geral ao hostname de webhook, mas também nunca o aponte para `8080`.

O hostname `app` também contém páginas públicas de proposta. Ao ativar Access,
crie exceções **Bypass** estreitas somente para `/`, `/solucoes/*`,
`/propostas/*`, `/pagamento/mock/*`, `/api/public/proposals/*` e
`/api/webhooks/payments/*`. Não libere `/api/*` inteiro. Se ainda não configurou
essas exceções, deixe Access desligado durante o teste com dados fictícios e
use a autenticação do PACEC; ative-o antes de convidar usuários reais.

## Preparação da VM

Instale na VM:

- Docker Engine e o plugin Docker Compose `2.24.4` ou superior, necessário
  para os overlays com `!override`;
- Git;
- `cloudflared` como serviço do sistema;
- OpenSSL e AWS CLI para backup criptografado no R2;
- cliente PostgreSQL compatível com a versão 17 (`psql` e `pg_restore`) para o
  teste obrigatório de restauração.

Mantenha somente SSH restrito ao IP administrativo como entrada da VM. Não
abra 80, 443, 8080 ou 8081. O Tunnel usa conexões de saída; se a política de
egress for restrita, libere TCP/UDP 7844 para a Cloudflare.

Use um diretório dedicado e restrinja o arquivo de ambiente:

```bash
sudo mkdir -p /opt/pacec
sudo chown "$USER":"$USER" /opt/pacec
cd /opt/pacec
git clone <URL-PRIVADA-DO-REPOSITORIO> .
cp .env.example .env
chmod 600 .env
```

## Cloudflare Tunnel, sem abstração

Antes de criar rotas, o domínio deve estar em uma zona Cloudflare **Active**.
Configure no registrador exatamente os nameservers atribuídos e confirme por um
resolvedor externo:

```bash
dig NS seu-dominio.com @1.1.1.1
```

Os servidores retornados precisam corresponder aos exibidos pela Cloudflare. O
token do Tunnel apenas autoriza o conector; ele não substitui domínio, DNS nem
Published application.

No painel Cloudflare Zero Trust:

1. Abra **Networks > Tunnels** e crie um túnel gerenciado remotamente chamado
   `pacec-production`.
2. Escolha Linux e execute na VM o comando de instalação apresentado pela
   própria Cloudflare. O token desse comando é secreto.
3. Em **Routes > Add route > Published application**, cadastre
   `app.seu-dominio.com` com serviço `http://localhost:8080`.
4. Cadastre `hooks.seu-dominio.com` com serviço
   `http://localhost:8081`. Não reutilize a porta `8080`.
5. Em Access, proteja `app.seu-dominio.com` com MFA e a lista de usuários
   autorizados, preservando apenas as exceções públicas listadas acima.
6. Confirme que `hooks.seu-dominio.com/`, `/login`, `/api/auth/login` e
   `/api/ready` retornam `404`, com o cabeçalho
   `X-PACEC-Edge: webhook-only`.
7. Confirme que `GET` na rota de webhook retorna `403`; somente `POST` é
   permitido nessa entrada.

O Tunnel cria os registros DNS e mantém uma conexão de saída persistente. Um
Quick Tunnel `trycloudflare.com` serve apenas para teste temporário do piloto e
não deve ser usado em produção.

Referências oficiais:

- <https://developers.cloudflare.com/tunnel/>
- <https://developers.cloudflare.com/tunnel/setup/>

## Secrets e `.env` de produção

Gere valores novos na VM. Não reutilize os segredos locais:

```bash
openssl rand -hex 32        # JWT_SECRET
openssl rand -base64 32     # ENCRYPTION_KEY: copie exatamente a saída
openssl rand -hex 32        # PRODUCTION_POSTGRES_PASSWORD
openssl rand -hex 32        # UAZAPI_WEBHOOK_SECRET
openssl rand -hex 32        # PADDLEOCR_API_TOKEN
```

Preencha no mínimo:

```dotenv
PRODUCTION_ORIGIN=https://app.seu-dominio.com
PRODUCTION_HTTP_PORT=8080
PRODUCTION_WEBHOOK_HTTP_PORT=8081
PRODUCTION_POSTGRES_PASSWORD=<segredo-novo>

JWT_SECRET=<segredo-novo-com-32-ou-mais-caracteres>
ENCRYPTION_KEY=<base64-de-exatamente-32-bytes>

UAZAPI_BASE_URL=https://sua-instancia.uazapi.com
UAZAPI_TOKEN=<SEU_TOKEN>
UAZAPI_INSTANCE_ID=<SEU_ID_DE_INSTANCIA>
UAZAPI_WEBHOOK_SECRET=<segredo-url-safe-de-64-caracteres>
UAZAPI_WEBHOOK_HMAC_SECRET=

R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<credencial-restrita-ao-bucket>
R2_SECRET_ACCESS_KEY=<segredo-da-credencial>
R2_BUCKET=pacec-documents-prod

PADDLEOCR_API_TOKEN=<segredo-novo>
PADDLEOCR_LANGUAGE=pt
PADDLEOCR_TIMEOUT_MS=600000
OCR_MAX_PDF_PAGES=10

SECURITY_ALERTS_ENABLED=true
DISCORD_ALERT_WEBHOOK_URL=https://discord.com/api/webhooks/<id>/<token>
```

`UAZAPI_WEBHOOK_HMAC_SECRET` permanece vazio. A configuração atual da Uazapi
não oferece assinatura HMAC. Preencher essa variável sem configurar a mesma
chave no emissor faz o PACEC rejeitar todos os webhooks com `401`.

O token mostrado em capturas da instância gratuita não deve ser reutilizado.
Copie diretamente do painel o token da instância paga `demo-instance` e nunca o envie
em mensagem, issue ou commit.

Para criar o primeiro escritório e usuário proprietário, preencha
temporariamente também:

```dotenv
PILOT_ORGANIZATION_NAME=<nome-do-escritorio>
PILOT_ORGANIZATION_SLUG=<identificador-url-safe>
PILOT_OWNER_NAME=<nome-do-proprietario>
PILOT_OWNER_EMAIL=<email-de-login>
PILOT_OWNER_PASSWORD=<senha-inicial-forte>
PILOT_TIMEZONE=America/Sao_Paulo
PILOT_UAZAPI_INSTANCE_ID=demo-instance
PILOT_UAZAPI_TOKEN=<o-mesmo-instance-token>
```

Os nomes `PILOT_*` são históricos; esse é o provisionador idempotente disponível
para criar a organização, usuário, funil, serviço e instância no banco novo.

Se `UAZAPI_INSTANCE_ID` ou o token mudar, não execute novamente o provisionador
completo, pois ele também redefine o proprietário. Faça backup, recoloque
temporariamente `PILOT_UAZAPI_INSTANCE_ID` e `PILOT_UAZAPI_TOKEN` no `.env` e
execute a rotação controlada pelo projeto de produção:

```bash
docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr run --rm \
  -e ALLOW_PILOT_UAZAPI_ROTATION=true api \
  bun run --filter @pacec/database pilot:rotate-uazapi
```

Remova novamente o token temporário depois do sucesso. O PACEC precisa ter uma
linha ativa para o mesmo `externalInstanceId` enviado pela Uazapi; caso
contrário, a entrega chega ao endpoint, mas termina em
`404 WhatsApp instance not found`.

## R2

Crie o bucket `pacec-documents-prod` sem acesso público e sem domínio público.
A credencial usada pela aplicação deve ter apenas Object Read & Write nesse
bucket. Não use token de conta global.

Para backups, crie `.env.backup`, fora do Git e com permissão `600`:

```dotenv
BACKUP_ENCRYPTION_PASSWORD=<segredo-exclusivo>
BACKUP_BUCKET=<bucket-de-backup>
BACKUP_PREFIX=production
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
BACKUP_ACCESS_KEY_ID=<credencial-exclusiva-de-backup>
BACKUP_SECRET_ACCESS_KEY=<segredo-da-credencial>
```

Configure retenção no bucket e teste a restauração mensalmente em um banco cujo
nome termine com `_restore_test`. Volume Docker não é backup.

O backup operacional é criado e relido no R2 por:

```bash
sh ./scripts/backup-production-postgres.sh
```

Depois de baixar um `.dump.enc` para uma máquina de restauração isolada, teste
com uma URL de banco cujo nome contenha `_restore_test`:

```bash
export BACKUP_ENCRYPTION_PASSWORD='<segredo-do-backup>'
sh ./scripts/restore-postgres.sh \
  ./pacec-production-<timestamp>.dump.enc \
  'postgresql://usuario:senha@host:5432/pacec_restore_test'
```

O script recusa por projeto qualquer destino cujo nome não contenha
`_restore_test`. Nunca aponte esse teste para o banco de produção.

## Uazapi e webhook

Primeiro conecte o WhatsApp em `https://sua-instancia.uazapi.com` e confirme o status
`connected`. Use o webhook da instância, não o Webhook Global.

Configure na instância `demo-instance`:

```text
URL: https://hooks.seu-dominio.com/api/webhooks/whatsapp/uazapi/demo-instance/<UAZAPI_WEBHOOK_SECRET>
Eventos: messages, messages_update, connection
Excluir: wasSentByApi
Adicionar evento à URL: não
Adicionar tipo da mensagem à URL: não
```

Não configure simultaneamente webhook global e webhook da instância. Isso pode
entregar o mesmo evento duas vezes. O Admin Token administra o servidor; o
Instance Token autentica chamadas da instância; nenhum deles é o segredo do
webhook.

## Validação e primeira subida

Na VM, valide o `.env` sem imprimir os valores:

```bash
sh ./scripts/validate-production.sh
```

O validador PowerShell equivalente pode conferir um arquivo de produção no
Windows:
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate-production.ps1`.
Os comandos de implantação abaixo, porém, são exclusivos da VM Linux. Para
executar o piloto no Windows, use o
[runbook operacional](operations-runbook.md), sem converter as continuações de
linha Bash para PowerShell.

Suba primeiro o banco, aplique as migrações e depois a stack:

```bash
docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr up -d postgres

docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr run --rm api bun run db:deploy

docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr run --rm \
  -e ALLOW_PILOT_CONFIGURATION=true api bun run pilot:configure

docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr up -d --build --wait
```

> Esta seção é exclusiva de produção. Para a rotina local do piloto, não adapte
> estes comandos e não use o overlay de produção. Siga o
> [runbook operacional de piloto versus produção](operations-runbook.md).

Depois do provisionamento, apague do `.env` os valores de
`PILOT_OWNER_PASSWORD` e `PILOT_UAZAPI_TOKEN`. Não execute `pilot:configure` em
atualizações comuns: ele redefine deliberadamente a senha do proprietário e a
configuração inicial.

Verifique:

```bash
docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr ps

curl --fail http://127.0.0.1:8080/api/ready
curl --fail https://app.seu-dominio.com/api/ready
```

Valide obrigatoriamente que o hostname sem Access não expõe o painel:

```bash
curl -i https://hooks.seu-dominio.com/
curl -i https://hooks.seu-dominio.com/login
curl -i -X POST https://hooks.seu-dominio.com/api/auth/login
curl -i https://hooks.seu-dominio.com/api/ready
curl -i https://hooks.seu-dominio.com/api/webhooks/whatsapp/uazapi/test/test
```

As quatro primeiras requisições devem retornar `404`. A última deve retornar
`403`, pois usa `GET` em uma entrada que aceita somente `POST`. Todas devem
incluir `X-PACEC-Edge: webhook-only`. Qualquer `200`, redirecionamento para o
painel ou resposta da API é bloqueante e indica que `hooks` foi apontado
incorretamente para `8080`.

Antes de toda atualização posterior, inicie somente o PostgreSQL e confirme um
backup externo antes de aplicar migrações:

```bash
docker compose --env-file .env -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml up -d postgres

sh ./scripts/backup-production-postgres.sh
```

Depois configure o webhook da Uazapi e envie uma mensagem consentida do número
de teste. O endpoint deve responder `202` e a conversa deve aparecer uma única
vez no painel.

## Cloudflare e segurança da borda

- desabilite cache para `/api/*`;
- habilite regras gerenciadas de WAF disponíveis no plano;
- aplique rate limit adicional a `/api/auth/login` e à rota de webhook;
- não registre a URL completa do webhook;
- não permita que outro DNS aponte diretamente para a VM;
- configure alertas de indisponibilidade para `/api/ready`;
- mantenha o hostname `hooks` fora do Access, mas restrito às rotas necessárias
  por WAF e sempre apontado para a entrada webhook-only `8081`.

O Nginx de produção fica publicado apenas em `127.0.0.1:8080` e
`127.0.0.1:8081` e confia em `CF-Connecting-IP` por esse motivo. Não altere os
binds para `0.0.0.0` sem rever todo o modelo de confiança.

## Antes de usar dados de cliente

1. Execute todos os cenários do [roteiro de homologação](pilot-homologation.md),
   agora no ambiente de produção com dados fictícios e um participante
   consentido.
2. Teste backup e restauração fora da VM.
3. Confirme bucket privado, MFA, alertas, ClamAV e readiness.
4. Registre política de retenção, exclusão e resposta a incidentes.
5. Só então autorize dados reais e volume gradual de mensagens.

Nunca execute em produção:

```text
docker compose down --volumes
docker volume prune
docker system prune --volumes
bun run db:reset
prisma migrate reset
bun run db:seed
```
