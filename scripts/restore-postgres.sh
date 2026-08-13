#!/usr/bin/env sh
set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: restore-postgres.sh <encrypted-dump> <restore-test-database-url>" >&2
  exit 2
fi

: "${BACKUP_ENCRYPTION_PASSWORD:?BACKUP_ENCRYPTION_PASSWORD is required}"

encrypted_dump="$1"
target_database_url="$2"

for required_command in mktemp openssl pg_restore psql; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    echo "Required command was not found: $required_command" >&2
    exit 3
  fi
done

if [ ! -f "$encrypted_dump" ] || [ ! -r "$encrypted_dump" ] || [ ! -s "$encrypted_dump" ]; then
  echo "Encrypted dump must be a readable, non-empty file: $encrypted_dump" >&2
  exit 3
fi

if ! actual_database_name="$(
  psql "$target_database_url" \
    -v ON_ERROR_STOP=1 \
    -Atqc 'SELECT current_database()' 2>/dev/null
)"; then
  echo 'Refusing restore: could not connect to and identify the target database.' >&2
  exit 3
fi
actual_database_name="$(printf %s "$actual_database_name" | tr -d '\r\n')"
case "$actual_database_name" in
  ?*_restore_test) ;;
  *)
    echo 'Refusing restore: the connected database name must end with _restore_test.' >&2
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

pg_restore --list "$dump_path" >/dev/null

pg_restore --exit-on-error --no-owner --no-acl \
  --clean --if-exists \
  --dbname "$target_database_url" \
  "$dump_path"

echo "Restore test completed."
