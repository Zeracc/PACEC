#!/usr/bin/env sh
set -eu

backup_env_file="${BACKUP_ENV_FILE:-.env.backup}"
if [ -f "$backup_env_file" ]; then
  set -a
  # Operator-managed file containing only KEY=value assignments.
  . "$backup_env_file"
  set +a
fi

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_ENCRYPTION_PASSWORD:?BACKUP_ENCRYPTION_PASSWORD is required}"
: "${BACKUP_BUCKET:?BACKUP_BUCKET is required}"
: "${R2_ENDPOINT:?R2_ENDPOINT is required}"
: "${BACKUP_ACCESS_KEY_ID:?BACKUP_ACCESS_KEY_ID is required}"
: "${BACKUP_SECRET_ACCESS_KEY:?BACKUP_SECRET_ACCESS_KEY is required}"

command -v pg_dump >/dev/null 2>&1
command -v pg_restore >/dev/null 2>&1
command -v openssl >/dev/null 2>&1
command -v aws >/dev/null 2>&1

timestamp="$(date -u +%Y-%m-%dT%H%M%SZ)"
temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT
umask 077

dump_path="$temporary_directory/pacec-$timestamp.dump"
encrypted_path="$dump_path.enc"

pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" >"$dump_path"
if [ ! -s "$dump_path" ]; then
  echo 'Backup aborted because pg_dump produced an empty file.' >&2
  exit 1
fi
pg_restore --list "$dump_path" >/dev/null
openssl enc -aes-256-cbc -salt -pbkdf2 \
  -in "$dump_path" \
  -out "$encrypted_path" \
  -pass env:BACKUP_ENCRYPTION_PASSWORD

AWS_ACCESS_KEY_ID="$BACKUP_ACCESS_KEY_ID" \
  AWS_SECRET_ACCESS_KEY="$BACKUP_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto \
  aws s3 cp "$encrypted_path" \
  "s3://$BACKUP_BUCKET/backups/$(basename "$encrypted_path")" \
  --endpoint-url "$R2_ENDPOINT"

AWS_ACCESS_KEY_ID="$BACKUP_ACCESS_KEY_ID" \
  AWS_SECRET_ACCESS_KEY="$BACKUP_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto \
  aws s3api head-object \
  --bucket "$BACKUP_BUCKET" \
  --key "backups/$(basename "$encrypted_path")" \
  --endpoint-url "$R2_ENDPOINT" >/dev/null

echo "Backup uploaded and verified: backups/$(basename "$encrypted_path")"
