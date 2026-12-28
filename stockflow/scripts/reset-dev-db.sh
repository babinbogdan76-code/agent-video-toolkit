#!/usr/bin/env bash
# Перестворює ЛОКАЛЬНУ базу розробки з міграцій. Відмовляється працювати з будь-якою іншою адресою.
set -euo pipefail
cd "$(dirname "$0")/.."
url="${DATABASE_URL:-$(sed -n 's/^DATABASE_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' .env)}"
case "$url" in
  *@localhost:*|*@127.0.0.1:*) ;;
  *) echo "Відмова: база не локальна." >&2; exit 1 ;;
esac
db="${url##*/}"; db="${db%%\?*}"
admin="${url%/*}/postgres"
psql "$admin" -qc "DROP DATABASE IF EXISTS \"$db\" WITH (FORCE)" -c "CREATE DATABASE \"$db\""
npx prisma migrate deploy
