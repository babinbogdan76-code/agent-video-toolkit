#!/usr/bin/env bash
# Перевіряє готовий образ так, як його запускає Railway: міграції, старт, готовність, зупинка за сигналом.
# Додаткова перевірка: дані та сеанс переживають заміну контейнера новим.
#   bash scripts/check-image.sh <образ> [образ PostgreSQL]
set -euo pipefail
image="${1:?Вкажіть назву образу}"
postgres="${2:-postgres:18-alpine}"
name="stockflow-check-$$"
port="${CHECK_PORT:-3900}"
secret="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
work="$(mktemp -d)"
cleanup() {
  docker rm -f "$name-db" "$name-app" > /dev/null 2>&1 || true
  docker network rm "$name" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
fail() { echo "ПОМИЛКА: $1" >&2; docker logs --tail 40 "$name-app" >&2 || true; exit 1; }

docker network create "$name" > /dev/null
docker run -d --name "$name-db" --network "$name" --network-alias db -e POSTGRES_PASSWORD=postgres "$postgres" > /dev/null
settings=(-e DATABASE_URL=postgresql://postgres:postgres@db:5432/postgres -e BETTER_AUTH_SECRET="$secret" -e APP_URL="http://localhost:$port" -e PORT=8080)

# Railway запускає Pre-deploy Command в окремому контейнері з того самого образу.
docker run --rm --network "$name" "${settings[@]}" "$image" node migrate/scripts/migrate.ts
echo "Міграції застосовано."

start() {
  docker rm -f "$name-app" > /dev/null 2>&1 || true
  docker run -d --name "$name-app" --network "$name" -p "$port:8080" "${settings[@]}" "$image" > /dev/null
  for _ in $(seq 1 60); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$port/api/ready")" = 200 ] && return
    sleep 0.5
  done
  fail "застосунок не став готовим за 30 с"
}
call() { curl -sS -o "$work/body" -w '%{http_code}' -b "$work/cookies" -c "$work/cookies" -H "origin: http://localhost:$port" "$@"; }

start
echo "Застосунок готовий: $(curl -s "http://localhost:$port/api/health")"
[ "$(docker exec "$name-app" id -u)" != 0 ] || fail "процес працює від імені root"
docker exec "$name-app" sh -c 'pg_dump --format=custom "$DATABASE_URL" | pg_restore --list' | grep -q "TABLE DATA public organizations" || fail "pg_dump не створює копію бази"

status="$(call -H 'content-type: application/json' -d '{"name":"Перевірка","organizationName":"Перевірка","email":"check@example.test","password":"перевірка-образу-1"}' "http://localhost:$port/api/auth/register")"
[ "$status" = 200 ] || fail "реєстрація: $status $(cat "$work/body")"
status="$(call -H 'content-type: application/json' -H "idempotency-key: $(cat /proc/sys/kernel/random/uuid)" -d '{"name":"Постачальник","contactName":"","phone":"","email":"","address":"","currency":"UAH","notes":""}' "http://localhost:$port/api/suppliers")"
[ "$status" = 200 ] || fail "створення запису: $status $(cat "$work/body")"

seconds="$(date +%s)"
docker stop -t 30 "$name-app" > /dev/null
[ $(( $(date +%s) - seconds )) -lt 15 ] || fail "застосунок не завершується за сигналом SIGTERM"
start
status="$(call "http://localhost:$port/suppliers")"
[ "$status" = 200 ] && grep -q "Постачальник" "$work/body" || fail "після нового контейнера дані або сеанс втрачено: $status"
echo "Новий контейнер бачить попередні дані, сеанс діє."
docker logs "$name-app" 2>&1 | grep -iE "error|warn|помилк" && fail "у журналі є помилки" || true
echo "Образ перевірено."
