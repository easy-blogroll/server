#!/usr/bin/env bash
set -euo pipefail

image=${1:?Specify a local image}
db=$(docker run -d --rm -e POSTGRES_HOST_AUTH_METHOD=trust --network none postgres:17)
app=
cleanup() {
  if [[ -n "$app" ]]; then
    docker logs "$app"
    docker rm -f "$app" >/dev/null
  fi
  docker stop "$db" >/dev/null
}
trap cleanup EXIT

for i in {1..120}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres

# Share only the disposable database's loopback interface.
app=$(docker run -d --network "container:$db" \
  -e DATABASE_URL=postgresql://postgres:test@127.0.0.1/postgres \
  -e BLOGROLL_ADMIN_PASSWORD=local-smoke-test -e TURNSTILE_SECRET_KEY=test \
  -e NODE_ENV=development "$image")
for i in {1..120}; do
  if docker exec "$app" node -e '
    fetch("http://127.0.0.1:3000/admin/login").then(async response => {
      if (!response.ok || !(await response.text()).includes("/admin/assets/")) process.exit(1);
    }).catch(() => process.exit(1));
  '; then exit 0; fi
  [[ $(docker inspect -f '{{.State.Running}}' "$app") == true ]] || exit 1
  sleep 1
done
exit 1
