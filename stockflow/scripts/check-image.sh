#!/usr/bin/env bash
# Перевіряє готовий образ так, як його запускає Railway: міграції, старт, готовність, зупинка за сигналом.
# Додаткова перевірка: дані та сеанс переживають заміну контейнера новим.
# Застосунок отримує стільки пам'яті, скільки радить RAILWAY_DEPLOYMENT.md: 1 ГБ.
#   bash scripts/check-image.sh <образ> [образ PostgreSQL]
set -euo pipefail
image="${1:?Вкажіть назву образу}"
postgres="${2:-postgres:18-alpine}"
name="stockflow-check-$$"
port="${CHECK_PORT:-3900}"
secret="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
work="$(mktemp -d)"
cleanup() {
  docker rm -f "$name-db" "$name-app" "$name-wrong" > /dev/null 2>&1 || true
  docker network rm "$name" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
fail() { echo "ПОМИЛКА: $1" >&2; docker logs --tail 40 "$name-app" >&2 || true; exit 1; }

docker network create "$name" > /dev/null
docker run -d --name "$name-db" --network "$name" --network-alias db -e POSTGRES_PASSWORD=postgres "$postgres" > /dev/null
settings=(-e DATABASE_URL=postgresql://postgres:postgres@db:5432/postgres -e BETTER_AUTH_SECRET="$secret" -e APP_URL="http://localhost:$port" -e PORT=8080)

code() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://localhost:$port$1"; }
launch() {
  docker rm -f "$name-app" > /dev/null 2>&1 || true
  docker run -d --name "$name-app" --network "$name" --memory 1g --memory-swap 1g -p "$port:8080" "${settings[@]}" "$image" > /dev/null
}

# Помилки першого запуску: власник бачить лише журнал, тому причина має бути в ньому.
status=0
wrong="$(timeout 30 docker run --rm --name "$name-wrong" -e DATABASE_URL= -e BETTER_AUTH_SECRET="$secret" -e APP_URL=oblik.example.com "$image" 2>&1)" || status=$?
[ "$status" = 1 ] || fail "з неправильними змінними застосунок мав зупинитися сам із кодом 1, а не $status"
grep -q "DATABASE_URL: " <<< "$wrong" && grep -q "APP_URL: " <<< "$wrong" || fail "журнал не називає неправильних змінних: $wrong"
launch
for _ in $(seq 1 60); do
  [ "$(code /api/health)" != 200 ] || fail "версія без міграцій прийняла користувачів"
  docker logs "$name-app" 2>&1 | grep "чекає на міграції" > /dev/null && break
  sleep 0.5
done
docker logs "$name-app" 2>&1 | grep "чекає на міграції" > /dev/null || fail "журнал не пояснює, що бракує міграцій"
echo "Без міграцій або з неправильними змінними версія не запускається, журнал пояснює причину."

# Railway запускає Pre-deploy Command в окремому контейнері з того самого образу.
docker run --rm --network "$name" "${settings[@]}" "$image" node migrate/scripts/migrate.ts
echo "Міграції застосовано."

# Як і Railway, чекаємо на успішну відповідь /api/health.
start() {
  launch
  for _ in $(seq 1 60); do
    [ "$(code /api/health)" = 200 ] && return
    sleep 0.5
  done
  fail "застосунок не став готовим за 30 с"
}
call() { curl -sS -o "$work/body" -w '%{http_code}' -b "$work/cookies" -c "$work/cookies" -H "origin: http://localhost:$port" "$@"; }

start
echo "Застосунок готовий: $(curl -s "http://localhost:$port/api/health")"
[ "$(docker exec "$name-app" id -u)" != 0 ] || fail "процес працює від імені root"
# Проксі Railway тримає неактивне з'єднання 60 секунд. Якщо застосунок закриє його раніше, частина запитів отримає 502.
curl -s -D - -o /dev/null "http://localhost:$port/api/health" | grep -i "keep-alive: timeout=65" > /dev/null || fail "застосунок закриває неактивні з'єднання раніше за проксі Railway"
# grep без -q: інакше він закриває канал після першого збігу, а pipefail вважає це помилкою.
docker exec "$name-app" sh -c 'pg_dump --format=custom "$DATABASE_URL" | pg_restore --list' | grep "TABLE DATA public organizations" > /dev/null || fail "pg_dump не створює копію бази"

status="$(call -H 'content-type: application/json' -d '{"name":"Перевірка","organizationName":"Перевірка","email":"check@example.test","password":"перевірка-образу-1"}' "http://localhost:$port/api/auth/register")"
[ "$status" = 200 ] || fail "реєстрація: $status $(cat "$work/body")"
status="$(call -H 'content-type: application/json' -H "idempotency-key: $(cat /proc/sys/kernel/random/uuid)" -d '{"name":"Постачальник","contactName":"","phone":"","email":"","address":"","currency":"UAH","notes":""}' "http://localhost:$port/api/suppliers")"
[ "$status" = 200 ] || fail "створення запису: $status $(cat "$work/body")"

# Файл на 60 КБ, який розпаковується у 40 МБ, має отримати відмову, а не забрати пам'ять усього контейнера.
docker exec -i "$name-app" node --input-type=module - < "$(dirname "$0")/lib/heavy-workbook.mjs" > "$work/heavy.xlsx"
status="$(call -H 'content-type: application/octet-stream' -H 'x-file-name: heavy.xlsx' --data-binary @"$work/heavy.xlsx" "http://localhost:$port/api/import" || true)"
[ "$status" = 422 ] && grep -q "завеликий після розпакування" "$work/body" || fail "важкий файл Excel: $status $(cat "$work/body")"
[ "$(docker inspect -f '{{.State.Running}} {{.State.OOMKilled}}' "$name-app")" = "true false" ] || fail "важкий файл Excel зупинив застосунок"
echo "Важкий файл Excel відхилено, застосунок працює."

seconds="$(date +%s)"
docker stop -t 30 "$name-app" > /dev/null
[ $(( $(date +%s) - seconds )) -lt 15 ] || fail "застосунок не завершується за сигналом SIGTERM"
start
status="$(call "http://localhost:$port/suppliers")"
[ "$status" = 200 ] && grep -q "Постачальник" "$work/body" || fail "після нового контейнера дані або сеанс втрачено: $status"
echo "Новий контейнер бачить попередні дані, сеанс діє."
docker logs "$name-app" 2>&1 | grep -iE "error|warn|помилк" && fail "у журналі є помилки" || true

# Збій бази: Railway постійно опитує /api/health, і відповідь має лишатися успішною, інакше він марно перезапускатиме застосунок.
docker stop "$name-db" > /dev/null
[ "$(code /api/health) $(code /api/ready)" = "200 503" ] || fail "без бази очікувалося 200 і 503, маємо $(code /api/health) і $(code /api/ready)"
docker start "$name-db" > /dev/null
for _ in $(seq 1 60); do [ "$(code /api/ready)" = 200 ] && break; sleep 0.5; done
status="$(call "http://localhost:$port/suppliers")"
[ "$status" = 200 ] && grep -q "Постачальник" "$work/body" || fail "після повернення бази застосунок не працює: $status"
echo "Збій бази застосунок пережив без перезапуску."
echo "Образ перевірено."
