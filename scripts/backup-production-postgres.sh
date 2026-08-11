#!/usr/bin/env sh
set -eu

backup_env_file="${BACKUP_ENV_FILE:-.env.backup}"
if [ -f "$backup_env_file" ]; then
  set -a
  # This operator-managed file must contain only KEY=value assignments.
  . "$backup_env_file"
  set +a
fi

: "${BACKUP_ENCRYPTION_PASSWORD:?BACKUP_ENCRYPTION_PASSWORD is required}"
: "${BACKUP_BUCKET:?BACKUP_BUCKET is required}"
: "${R2_ENDPOINT:?R2_ENDPOINT is required}"
: "${BACKUP_ACCESS_KEY_ID:?BACKUP_ACCESS_KEY_ID is required}"
: "${BACKUP_SECRET_ACCESS_KEY:?BACKUP_SECRET_ACCESS_KEY is required}"

command -v docker >/dev/null 2>&1
command -v openssl >/dev/null 2>&1
command -v aws >/dev/null 2>&1

compose() {
  docker compose \
    --env-file "${PRODUCTION_ENV_FILE:-.env}" \
    -p pacec-production \
    -f docker-compose.yml \
    -f deploy/docker-compose.production.yml \
    "$@"
}

attempt=0
until compose exec -T postgres \
  pg_isready -U pacec_production -d pacec_production >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 20 ]; then
    echo 'Production PostgreSQL did not become ready for backup.' >&2
    exit 1
  fi
  sleep 3
done

timestamp="$(date -u +%Y-%m-%dT%H%M%SZ)"
temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT
umask 077

dump_path="$temporary_directory/pacec-production-$timestamp.dump"
encrypted_path="$dump_path.enc"
backup_prefix="${BACKUP_PREFIX:-production}"
backup_key="$backup_prefix/$(basename "$encrypted_path")"

compose exec -T postgres \
  pg_dump \
  --username=pacec_production \
  --dbname=pacec_production \
  --format=custom \
  --no-owner \
  --no-acl >"$dump_path"

if [ ! -s "$dump_path" ]; then
  echo 'Backup aborted because pg_dump produced an empty file.' >&2
  exit 1
fi

openssl enc -aes-256-cbc -salt -pbkdf2 \
  -in "$dump_path" \
  -out "$encrypted_path" \
  -pass env:BACKUP_ENCRYPTION_PASSWORD

AWS_ACCESS_KEY_ID="$BACKUP_ACCESS_KEY_ID" \
  AWS_SECRET_ACCESS_KEY="$BACKUP_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto \
  aws s3 cp "$encrypted_path" "s3://$BACKUP_BUCKET/$backup_key" \
  --endpoint-url "$R2_ENDPOINT" \
  --sse AES256

AWS_ACCESS_KEY_ID="$BACKUP_ACCESS_KEY_ID" \
  AWS_SECRET_ACCESS_KEY="$BACKUP_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto \
  aws s3api head-object \
  --bucket "$BACKUP_BUCKET" \
  --key "$backup_key" \
  --endpoint-url "$R2_ENDPOINT" >/dev/null

echo "Verified encrypted production backup: s3://$BACKUP_BUCKET/$backup_key"

