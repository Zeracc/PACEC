# Operação e ambientes

## Ambiente local completo

O banco continua disponível isoladamente com `bun run db:up`. Para subir o
produto inteiro em containers:

```bash
docker compose --profile full up -d --build
docker compose exec api bun run --filter @pacec/database migrate:deploy
```

O proxy responde em `http://localhost:8080`, encaminhando `/api` para a API e
as demais rotas para o Next.js.

## Homologação

A homologação usa projeto, banco, número da Uazapi, secrets e bucket R2
exclusivos. Nunca copie dados de produção para esse ambiente.

Defina `IMAGE_REPOSITORY` no servidor usando somente letras minúsculas. Para
este repositório:

```dotenv
IMAGE_REPOSITORY=zeracc/pacec
```

O nome visível do repositório GitHub pode continuar `PACEC`; a restrição de
minúsculas pertence apenas ao caminho das imagens OCI no GHCR.

```bash
docker compose \
  -p pacec-staging \
  -f docker-compose.yml \
  -f deploy/docker-compose.staging.yml \
  --profile full pull

docker compose \
  -p pacec-staging \
  -f docker-compose.yml \
  -f deploy/docker-compose.staging.yml \
  --profile full up -d --no-build
```

Antes de trocar a versão, registre o `IMAGE_TAG` atual. Para rollback, restaure
esse valor e execute novamente `up -d --no-build`. Migrações destrutivas ou
incompatíveis exigem plano próprio de rollback e aprovação.

TLS deve terminar no proxy externo da infraestrutura. A API rejeita tráfego
não HTTPS em produção e confia em `X-Forwarded-Proto` quando `TRUST_PROXY=true`.

## Backups

O script `scripts/backup-postgres.sh` gera `pg_dump` no formato custom,
criptografa o artefato e o envia para um bucket S3/R2 externo. Configure
`BACKUP_ENCRYPTION_PASSWORD`, `BACKUP_BUCKET`, `R2_ENDPOINT` e as credenciais
AWS compatíveis no ambiente do job.

Exemplo de cron diário às 03:15:

```cron
15 3 * * * /opt/pacec/scripts/backup-postgres.sh >> /var/log/pacec-backup.log 2>&1
```

A restauração deve ser ensaiada mensalmente em um banco vazio e separado:

```bash
scripts/restore-postgres.sh backups/pacec-2026-07-28T030000Z.dump.enc \
  postgresql://usuario:senha@host:5432/pacec_restore_test
```

O script recusa destino sem o sufixo `_restore_test`, reduzindo o risco de
sobrescrever um banco operacional. A retenção padrão dos dumps é 30 dias; a
política equivalente do bucket R2 deve ser configurada no painel do provedor.

## Docker Desktop no Windows

Se o daemon retornar `read-only file system` ou `input/output error`, pare os
builds e feche o Docker Desktop. Execute `wsl --shutdown`, abra o Docker
Desktop novamente e aguarde o engine ficar disponível antes de subir os
containers.

Não use **Reset to factory defaults** sem antes copiar ou exportar os dados
necessários: essa ação remove containers, imagens e volumes locais. Se o disco
continuar somente leitura após reiniciar o Windows, use o diagnóstico do
Docker Desktop e preserve o VHD de dados antes de qualquer reparo destrutivo.
