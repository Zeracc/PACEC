#!/usr/bin/env sh
set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: restore-postgres.sh <encrypted-dump> <restore-test-database-url>" >&2
  exit 2
fi

: "${BACKUP_ENCRYPTION_PASSWORD:?BACKUP_ENCRYPTION_PASSWORD is required}"

encrypted_dump="$1"
target_database_url="$2"

case "$target_database_url" in
  *_restore_test* ) ;;
  * )
    echo "Refusing restore: target database must contain _restore_test." >&2
    exit 3
    ;;
esac

temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT
dump_path="$temporary_directory/restore.dump"

openssl enc -d -aes-256-cbc -pbkdf2 \
  -in "$encrypted_dump" \
  -out "$dump_path" \
  -pass env:BACKUP_ENCRYPTION_PASSWORD

pg_restore --exit-on-error --no-owner --no-acl \
  --clean --if-exists \
  --dbname "$target_database_url" \
  "$dump_path"

echo "Restore test completed."
