#!/usr/bin/env sh
set -eu

env_file="${1:-.env}"

if [ ! -f "$env_file" ]; then
  echo "Environment file was not found: $env_file" >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo 'docker was not found in PATH.' >&2
  exit 1
fi
compose_version="$(docker compose version --short 2>/dev/null || true)"
compose_version="${compose_version#v}"
compose_version="${compose_version%%-*}"
minimum_compose_version='2.24.4'
oldest_compose_version="$(printf '%s\n%s\n' "$minimum_compose_version" "$compose_version" | sort -V | head -n 1)"
if [ "$oldest_compose_version" != "$minimum_compose_version" ]; then
  echo "Docker Compose 2.24.4 or newer is required; found ${compose_version:-unknown}." >&2
  exit 1
fi

read_value() {
  awk -F= -v key="$1" '
    $1 == key {
      sub(/^[^=]*=/, "")
      gsub(/^[[:space:]]+|[[:space:]]+$/, "")
      if (($0 ~ /^".*"$/) || ($0 ~ /^\047.*\047$/)) {
        print substr($0, 2, length($0) - 2)
      } else {
        print
      }
      exit
    }
  ' "$env_file"
}

require_secret() {
  name="$1"
  minimum_length="${2:-1}"
  value="$(read_value "$name")"
  length="$(printf %s "$value" | wc -c | tr -d ' ')"
  case "$value" in
    ''|*replace-with*|*'<'*'>'*|*your-*)
      echo "$name is missing or is a placeholder." >&2
      exit 1
      ;;
  esac
  if [ "$length" -lt "$minimum_length" ]; then
    echo "$name is too short." >&2
    exit 1
  fi
}

for name in \
  PRODUCTION_ORIGIN PRODUCTION_POSTGRES_PASSWORD JWT_SECRET ENCRYPTION_KEY \
  R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET \
  PADDLEOCR_API_TOKEN DISCORD_ALERT_WEBHOOK_URL
do
  require_secret "$name"
done

if [ -n "$(read_value PACEC_SECRETS_DIRECTORY)" ]; then
  echo 'Docker Secrets deployment is experimental and not supported by the canonical production validator. Keep PACEC_SECRETS_DIRECTORY unset and use the protected .env flow.' >&2
  exit 1
fi

require_secret JWT_SECRET 32
if [ -n "$(read_value UAZAPI_WEBHOOK_SECRET)" ]; then
  require_secret UAZAPI_WEBHOOK_SECRET 32
  require_secret UAZAPI_INSTANCE_ID
fi
if [ -n "$(read_value META_APP_SECRET)$(read_value META_WEBHOOK_VERIFY_TOKEN)" ]; then
  require_secret META_APP_SECRET 16
  require_secret META_WEBHOOK_VERIFY_TOKEN 16
fi
require_secret PADDLEOCR_API_TOKEN 24

hmac_secret="$(read_value UAZAPI_WEBHOOK_HMAC_SECRET)"
if [ -n "$hmac_secret" ]; then
  require_secret UAZAPI_WEBHOOK_HMAC_SECRET 32
fi

production_origin="$(read_value PRODUCTION_ORIGIN)"
if ! printf %s "$production_origin" | grep -Eq '^https://[^/]+$'; then
  echo 'PRODUCTION_ORIGIN must be an HTTPS origin without a path or trailing slash.' >&2
  exit 1
fi

discord_webhook="$(read_value DISCORD_ALERT_WEBHOOK_URL)"
if ! printf %s "$discord_webhook" | grep -Eq '^https://(discord\.com|discordapp\.com)/api/webhooks/'; then
  echo 'DISCORD_ALERT_WEBHOOK_URL must be an HTTPS Discord webhook.' >&2
  exit 1
fi

encryption_key="$(read_value ENCRYPTION_KEY)"
decoded_length="$(
  printf %s "$encryption_key" | base64 -d 2>/dev/null | wc -c | tr -d ' '
)"
if [ "$decoded_length" -ne 32 ]; then
  echo 'ENCRYPTION_KEY must be exactly 32 bytes encoded as base64.' >&2
  exit 1
fi

for ignored_pattern in '.env' '.env.*' '.runtime' '.secrets' 'backups' '*.dump' '*.dump.enc'; do
  if ! grep -Fqx "$ignored_pattern" .dockerignore; then
    echo ".dockerignore must exclude $ignored_pattern from Docker build contexts." >&2
    exit 1
  fi
done

docker compose \
  --env-file "$env_file" \
  -p pacec-production \
  -f docker-compose.yml \
  -f deploy/docker-compose.production.yml \
  --profile full --profile ocr config --quiet

echo 'Production configuration passed local secret and Compose validation.'
echo 'External Tunnel, WAF, R2 privacy, backup restore and retention still require manual verification.'
