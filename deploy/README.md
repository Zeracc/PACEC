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

Configure também um arquivo `.env.backup`, fora do Git e legível somente pelo
usuário de deploy. Use `.env.backup.example` como referência:

```dotenv
BACKUP_ENCRYPTION_PASSWORD=
BACKUP_BUCKET=
BACKUP_PREFIX=backups
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
BACKUP_ACCESS_KEY_ID=
BACKUP_SECRET_ACCESS_KEY=
```

As credenciais de backup devem ter acesso apenas ao bucket/prefixo destinado a
backups. No servidor Linux:

```bash
chmod 600 .env.backup
command -v docker openssl aws curl
```

O deploy suportado é executado pelo script, e não por uma sequência manual
incompleta:

```bash
IMAGE_TAG=<tag-imutável> sh scripts/deploy-staging.sh
```

Ele executa, nesta ordem:

1. identifica a imagem atualmente ativa para possível rollback;
2. inicia o PostgreSQL reconectando o volume existente;
3. gera um `pg_dump`, criptografa, envia ao R2 e confirma o objeto;
4. baixa as novas imagens;
5. executa `prisma migrate deploy`;
6. atualiza os containers;
7. aguarda `/api/ready`;
8. restaura as imagens anteriores se o readiness falhar.

Qualquer falha de backup interrompe o processo antes do `pull` e da migração.
O rollback restaura somente as imagens da aplicação: migrações nunca são
revertidas automaticamente.

Para diagnóstico, os comandos equivalentes de download e inicialização são:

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

Não use essa sequência manual para contornar uma falha do backup automatizado.
Antes de trocar a versão, ainda é recomendável registrar o `IMAGE_TAG` atual.

Toda migração deve ser compatível com a versão anterior da aplicação:

1. **expandir** o schema com estruturas novas e opcionais;
2. publicar código capaz de operar durante a transição;
3. preencher ou migrar dados separadamente;
4. **contrair** e remover estruturas antigas em uma versão posterior.

Migrações destrutivas ou incompatíveis exigem plano próprio, janela de
manutenção, backup restaurado em ambiente separado e aprovação explícita.

TLS deve terminar no proxy externo da infraestrutura. A API rejeita tráfego
não HTTPS em produção e confia em `X-Forwarded-Proto` quando `TRUST_PROXY=true`.

## Backups

O deploy de staging usa `scripts/backup-staging-postgres.sh`. O dump é produzido
pelo próprio container PostgreSQL, transferido apenas pelo fluxo do processo,
criptografado em diretório temporário e enviado para um bucket S3/R2 externo.
Após o upload, o script executa `head-object`; sem confirmação remota o deploy
falha.

O script genérico `scripts/backup-postgres.sh` continua disponível para bancos
gerenciados acessíveis diretamente por `DATABASE_URL`.

Exemplo de cron diário às 03:15:

```cron
15 3 * * * cd /opt/pacec && sh scripts/backup-staging-postgres.sh >> /var/log/pacec-backup.log 2>&1
```

A restauração deve ser ensaiada mensalmente em um banco vazio e separado:

```bash
scripts/restore-postgres.sh backups/pacec-2026-07-28T030000Z.dump.enc \
  postgresql://usuario:senha@host:5432/pacec_restore_test
```

O script recusa destino sem o sufixo `_restore_test`, reduzindo o risco de
sobrescrever um banco operacional. A retenção padrão dos dumps é 30 dias; a
política equivalente do bucket R2 deve ser configurada no painel do provedor.

Um volume Docker não é backup. `docker compose down` preserva volumes nomeados,
mas `down --volumes`, `docker volume rm`, limpezas com volumes e o reset do
Docker Desktop podem removê-los. Esses comandos são proibidos no servidor sem
procedimento formal de desativação e cópias restauráveis.

O nome do projeto `pacec-staging` e o volume
`pacec_staging_postgres_data` também são invariantes operacionais. Alterá-los
cria outro volume vazio e pode fazer o banco existente parecer perdido.

## Docker Desktop no Windows

Se o daemon retornar `read-only file system` ou `input/output error`, pare os
builds e feche o Docker Desktop. Execute `wsl --shutdown`, abra o Docker
Desktop novamente e aguarde o engine ficar disponível antes de subir os
containers.

Não use **Reset to factory defaults** sem antes copiar ou exportar os dados
necessários: essa ação remove containers, imagens e volumes locais. Se o disco
continuar somente leitura após reiniciar o Windows, use o diagnóstico do
Docker Desktop e preserve o VHD de dados antes de qualquer reparo destrutivo.
