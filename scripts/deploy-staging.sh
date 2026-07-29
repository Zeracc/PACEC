#!/usr/bin/env sh
set -eu

: "${IMAGE_TAG:?IMAGE_TAG is required}"

compose_files="-f docker-compose.yml -f deploy/docker-compose.staging.yml"
export IMAGE_TAG

docker compose -p pacec-staging $compose_files --profile full pull
docker compose -p pacec-staging $compose_files --profile full run --rm api \
  bun run --filter @pacec/database migrate:deploy
docker compose -p pacec-staging $compose_files --profile full up -d --no-build

attempt=0
until curl --fail --silent --show-error http://127.0.0.1:8080/api/ready >/dev/null; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 12 ]; then
    echo "Staging readiness check failed." >&2
    exit 1
  fi
  sleep 5
done

echo "Staging deployed with image tag $IMAGE_TAG."
