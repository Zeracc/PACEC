#!/usr/bin/env sh
set -eu

: "${IMAGE_TAG:?IMAGE_TAG is required}"

export IMAGE_TAG

staging_http_port="${STAGING_HTTP_PORT:-8080}"
case "$staging_http_port" in
  ''|*[!0-9]*)
    echo 'STAGING_HTTP_PORT must be an integer from 1 through 65535.' >&2
    exit 2
    ;;
esac
if ! awk -v port="$staging_http_port" 'BEGIN { exit !(port >= 1 && port <= 65535) }'; then
  echo 'STAGING_HTTP_PORT must be an integer from 1 through 65535.' >&2
  exit 2
fi

compose() {
  docker compose \
    -p pacec-staging \
    -f docker-compose.yml \
    -f deploy/docker-compose.staging.yml \
    "$@"
}

wait_for_readiness() {
  attempt=0
  until curl --fail --silent --show-error \
    "http://127.0.0.1:$staging_http_port/api/ready" >/dev/null; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 12 ]; then
      return 1
    fi
    sleep 5
  done
}

previous_image_tag=""
api_container_id="$(compose ps -q api 2>/dev/null || true)"
if [ -n "$api_container_id" ]; then
  previous_api_image="$(
    docker inspect --format '{{.Config.Image}}' "$api_container_id"
  )"
  case "$previous_api_image" in
    *@*) ;;
    *:*) previous_image_tag="${previous_api_image##*:}" ;;
  esac
fi

# The database may be stopped between maintenance windows. Starting this service
# reconnects the existing named volume; it does not initialize a new database
# unless the volume is genuinely empty.
compose up -d postgres

# A failed or unverified off-host backup aborts the deployment before images or
# schema are changed.
sh ./scripts/backup-staging-postgres.sh

compose --profile full --profile ocr pull
compose --profile full --profile ocr run --rm api \
  bun run --filter @pacec/database migrate:deploy
compose --profile full --profile ocr up -d --no-build --wait --wait-timeout 300

if wait_for_readiness; then
  echo "Staging deployed with image tag $IMAGE_TAG."
  exit 0
fi

echo "Staging readiness check failed for image tag $IMAGE_TAG." >&2

if [ -z "$previous_image_tag" ] || [ "$previous_image_tag" = "$IMAGE_TAG" ]; then
  echo "No distinct previous image tag is available for automatic rollback." >&2
  exit 1
fi

echo "Rolling application containers back to image tag $previous_image_tag." >&2
IMAGE_TAG="$previous_image_tag"
export IMAGE_TAG
compose --profile full --profile ocr up -d --no-build --wait --wait-timeout 300

if wait_for_readiness; then
  echo "Application rollback completed with image tag $previous_image_tag." >&2
else
  echo "Rollback readiness check also failed; manual intervention is required." >&2
fi

# Database migrations are intentionally not reversed automatically. Every
# production migration must remain compatible with the previous application
# version (expand/contract strategy).
exit 1
