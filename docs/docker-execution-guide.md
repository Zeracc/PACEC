# Guia de execução: Docker, modo híbrido e proteção do banco

Este documento define como executar o PACEC em desenvolvimento, testes, piloto
e staging. O objetivo é deixar claro onde cada processo roda, qual banco é
utilizado e quais comandos podem afetar dados.

## Resposta rápida

No piloto iniciado com o perfil `full`, os componentes centrais rodam em
Docker:

```text
Docker
├── PostgreSQL
├── API
├── worker
├── painel web
└── proxy Nginx

Máquina Windows
├── Docker Desktop e Docker CLI
├── script de backup do piloto
├── Prisma Studio, quando utilizado
└── túnel HTTPS, quando executado com ngrok ou equivalente

Serviços externos
├── Uazapi
└── R2, somente quando habilitado ou usado para backups remotos
```

Portanto, a aplicação fica toda em Docker, mas ferramentas administrativas e
serviços externos não fazem parte do Compose.

## Modos de execução

| Modo                    | Aplicações               | PostgreSQL                   | Uso recomendado                                    |
| ----------------------- | ------------------------ | ---------------------------- | -------------------------------------------------- |
| Desenvolvimento híbrido | Local, com `bun run dev` | Docker                       | Alterar código rapidamente                         |
| Produto completo local  | Docker                   | Docker                       | Validar imagens, proxy e integração entre serviços |
| Piloto com Uazapi       | Docker                   | Docker persistente exclusivo | Homologar WhatsApp real                            |
| Testes automatizados    | Local                    | Docker em `tmpfs`            | Executar as suítes                                 |
| Staging/escritório      | Docker                   | Docker atualmente            | Ambiente operacional controlado                    |

Para desenvolvimento diário, prefira o modo híbrido. Para homologar exatamente
o pacote que será implantado, use tudo em Docker.

## 1. Desenvolvimento híbrido

Neste modo, somente os bancos rodam em Docker. API, worker e painel rodam
diretamente no Windows com Bun.

```text
Docker: PostgreSQL de desenvolvimento + PostgreSQL de testes
Local:  API + worker + web + Prisma CLI
```

Inicialização:

```powershell
bun install
bun run db:up
bun run db:deploy
bun run dev
```

Endereços:

```text
Painel: http://localhost:3000
API:    http://localhost:3001
Banco:  localhost:5432
Teste:  localhost:5433
```

O comando `bun run db:deploy` é executado localmente e usa a `DATABASE_URL` do
arquivo `.env`.

Para encerrar:

```powershell
bun run db:down
```

Esse `down` remove os containers dos bancos, mas preserva o volume do banco de
desenvolvimento.

## 2. Produto completo local com provider mock

Esse modo valida as imagens Docker sem usar WhatsApp real:

```powershell
docker compose --profile full build
docker compose up -d postgres
docker compose --profile full run --rm api bun run db:deploy
docker compose --profile full up -d
```

O painel fica em:

```text
http://localhost:8080
```

Somente em desenvolvimento local, dados demonstrativos podem ser criados com:

```powershell
docker compose --profile full run --rm api bun run db:seed
```

Nunca execute `db:seed` no piloto, staging ou produção.

Para encerrar sem apagar o banco:

```powershell
docker compose --profile full down
```

## 3. Piloto completo com Uazapi

O piloto combina o arquivo-base com o overlay
`docker-compose.pilot.yml`. O nome `pacec-pilot` deve ser mantido em todos os
comandos.

### Primeira inicialização

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full build

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d postgres

powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-pilot-postgres.ps1

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm api bun run db:deploy

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm api bun run pilot:configure

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d
```

O primeiro backup pode conter um banco vazio. Ele confirma que o procedimento
funciona antes da entrada de dados reais.

Depois da configuração inicial:

```dotenv
ALLOW_PILOT_CONFIGURATION=false
```

### Atualizações posteriores

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full build

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d postgres

powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-pilot-postgres.ps1

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm api bun run db:deploy

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d
```

Não execute `pilot:configure` em toda atualização. Ele atualiza deliberadamente
a senha do administrador, o token Uazapi e outras configurações do piloto.

Se a instância temporária da Uazapi expirar, atualize os dois IDs e os dois
tokens no `.env` e use o comando direcionado:

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm -e ALLOW_PILOT_UAZAPI_ROTATION=true api bun run --filter @pacec/database pilot:rotate-uazapi

docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d --force-recreate api worker
```

Esse procedimento preserva a instância anterior como inativa e não
reprovisiona o escritório.

### Verificação e encerramento

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full ps

Invoke-RestMethod http://localhost:8080/api/ready
```

Para encerrar:

```powershell
docker compose -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full down
```

O volume `pacec-pilot_pacec_pilot_postgres_data` permanece.

## 4. Testes automatizados

O banco de testes usa `tmpfs`. Seus dados são descartados quando o container é
removido.

```powershell
docker compose up -d postgres-test
bun run test:database
bun run test:auth
bun run test:whatsapp
bun run test:commercial
bun run test:worker
```

Os testes e o Prisma rodam localmente; somente o PostgreSQL de testes roda em
Docker.

O banco de testes nunca pode receber `DATABASE_URL` do piloto, staging ou
produção.

## 5. Staging e implantação em escritório

Na arquitetura atual, PostgreSQL, API, worker, painel e proxy rodam em
containers no servidor. Uazapi e R2 são externos. O script de deploy e as
ferramentas `openssl`, `aws` e `curl` rodam no host Linux.

O único fluxo suportado é:

```bash
IMAGE_TAG=<tag-imutável> sh scripts/deploy-staging.sh
```

Esse script:

1. identifica a versão ativa;
2. inicia o PostgreSQL com o volume existente;
3. cria, criptografa, envia e confirma o backup remoto;
4. baixa imagens;
5. executa `prisma migrate deploy`;
6. atualiza os containers;
7. verifica o readiness;
8. restaura a versão anterior da aplicação se necessário.

No staging, o R2 é obrigatório tanto para mídias quanto para o backup remoto. No
piloto local, ele continua opcional quando:

```dotenv
STORAGE_PROVIDER=disabled
```

Para uma implantação definitiva, um PostgreSQL gerenciado com backup automático
e recuperação pontual é preferível ao banco no mesmo servidor Docker. Até essa
evolução, são obrigatórios volume persistente, backup externo criptografado e
testes periódicos de restauração.

## Onde um comando é executado

### Comando local

```powershell
bun run db:deploy
```

O Bun e o Prisma rodam no Windows. A conexão vem do `.env`.

### Dentro de um container já ativo

```powershell
docker compose exec api bun run db:deploy
```

`exec` exige que o container `api` já esteja em execução.

### Em um container temporário

```powershell
docker compose run --rm api bun run db:deploy
```

`run` cria um container temporário usando a configuração da API. `--rm` remove
somente esse container quando o comando termina. O PostgreSQL e seu volume não
são removidos.

Para migrações antes de iniciar a aplicação completa, prefira `run --rm`.

## Função dos comandos Docker

| Comando                        | Função                          | Banco persistente          |
| ------------------------------ | ------------------------------- | -------------------------- |
| `docker compose build`         | Constrói imagens                | Não altera                 |
| `docker compose pull`          | Baixa imagens                   | Não altera                 |
| `docker compose up -d`         | Inicia ou reconcilia containers | Preserva o volume          |
| `docker compose up -d --build` | Constrói e inicia               | Preserva o volume          |
| `docker compose stop`          | Para sem remover containers     | Preserva                   |
| `docker compose restart`       | Reinicia containers atuais      | Preserva                   |
| `docker compose down`          | Remove containers e rede        | Preserva volumes nomeados  |
| `docker compose ps`            | Mostra o estado                 | Somente leitura            |
| `docker compose logs`          | Mostra logs                     | Somente leitura            |
| `docker compose exec`          | Executa em container ativo      | Depende do comando interno |
| `docker compose run --rm`      | Executa em container temporário | Depende do comando interno |

`restart` não incorpora necessariamente alterações de imagem, Compose ou
variáveis. Depois de alterar configuração, use `up -d`.

## Função dos comandos do banco

| Comando                               | Ambiente permitido                 | Função                              |
| ------------------------------------- | ---------------------------------- | ----------------------------------- |
| `bun run db:migrate -- --name <nome>` | Desenvolvimento local              | Cria e aplica uma nova migração     |
| `bun run db:deploy`                   | Todos, com backup no ambiente real | Aplica apenas migrações pendentes   |
| `bun run db:seed`                     | Desenvolvimento local              | Cria dados demonstrativos           |
| `bun run db:reset`                    | Desenvolvimento descartável        | Apaga e recria o banco              |
| `bun run db:test:reset`               | Somente banco de testes            | Apaga e recria o banco de testes    |
| `bun run pilot:configure`             | Configuração inicial controlada    | Cria ou atualiza dados do piloto    |
| `bun run pilot:rotate-uazapi`         | Piloto                             | Rotaciona somente instância e token |

`db:deploy` não apaga automaticamente o banco, mas o SQL de cada migração deve
ser revisado e um backup deve existir antes de executá-lo em ambiente real.

## Volumes e identidade dos ambientes

| Ambiente        | Volume ou armazenamento                     |
| --------------- | ------------------------------------------- |
| Desenvolvimento | `pacec_pacec_postgres_data`                 |
| Testes          | `tmpfs`, descartável                        |
| Piloto          | `pacec-pilot_pacec_pilot_postgres_data`     |
| Staging         | `pacec-staging_pacec_staging_postgres_data` |

O nome passado em `-p` faz parte da identidade do volume. Alterar
`pacec-pilot` para outro nome cria outro projeto e normalmente outro volume
vazio. O volume anterior continua existindo, mas a aplicação pode aparentar ter
perdido o banco.

As variáveis `POSTGRES_DB`, `POSTGRES_USER` e `POSTGRES_PASSWORD` inicializam
somente um volume vazio. Alterar a senha no `.env` não muda automaticamente a
senha de um usuário PostgreSQL já existente.

## Comandos proibidos em ambientes reais

Não execute no piloto, staging ou produção:

```text
docker compose down -v
docker compose down --volumes
docker volume rm
docker volume prune
docker system prune --volumes
bun run db:reset
prisma migrate reset
bun run db:seed
```

Também não use **Reset to factory defaults** no Docker Desktop sem uma cópia
externa restaurável.

## Regra prática de decisão

```text
Estou alterando código?
└── Desenvolvimento híbrido.

Estou testando imagem, proxy ou WhatsApp real?
└── Piloto completo em Docker.

Estou executando testes automatizados?
└── Testes locais + PostgreSQL de testes em Docker.

Estou atualizando um escritório?
└── Backup externo confirmado + deploy de staging.
```

Antes de qualquer migração em ambiente real:

```text
identificar ambiente
→ confirmar projeto e volume
→ criar backup
→ confirmar backup fora da máquina
→ revisar migrações
→ executar db:deploy
→ atualizar aplicação
→ verificar readiness e fluxo principal
```
