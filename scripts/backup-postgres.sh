#!/usr/bin/env sh
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_ENCRYPTION_PASSWORD:?BACKUP_ENCRYPTION_PASSWORD is required}"
: "${BACKUP_BUCKET:?BACKUP_BUCKET is required}"
: "${R2_ENDPOINT:?R2_ENDPOINT is required}"

timestamp="$(date -u +%Y-%m-%dT%H%M%SZ)"
temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT

dump_path="$temporary_directory/pacec-$timestamp.dump"
encrypted_path="$dump_path.enc"

pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" > "$dump_path"
openssl enc -aes-256-cbc -salt -pbkdf2 \
  -in "$dump_path" \
  -out "$encrypted_path" \
  -pass env:BACKUP_ENCRYPTION_PASSWORD

aws s3 cp "$encrypted_path" \
  "s3://$BACKUP_BUCKET/backups/$(basename "$encrypted_path")" \
  --endpoint-url "$R2_ENDPOINT" \
  --sse AES256

echo "Backup uploaded: backups/$(basename "$encrypted_path")"
