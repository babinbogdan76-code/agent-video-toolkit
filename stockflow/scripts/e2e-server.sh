#!/usr/bin/env bash
# Запускає production-збірку на окремій порожній базі для наскрізних тестів. Спершу потрібна збірка: npm run build.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .next/standalone/server.js ] || { echo "Немає збірки. Виконайте npm run build." >&2; exit 1; }

export DATABASE_URL="${E2E_DATABASE_URL:-postgresql://postgres:postgres@localhost:5432/stockflow_e2e}"
export PORT="${E2E_PORT:-3100}"
export APP_URL="http://localhost:$PORT"
# Кожен запуск має власний секрет: він нічого не захищає, крім тимчасової бази.
export BETTER_AUTH_SECRET="$(node -p 'crypto.randomBytes(32).toString("hex")')"
export REGISTRATION_MODE=open NODE_ENV=production HOSTNAME=0.0.0.0
# Сховище фото: маленький S3-сумісний сервер із tests/e2e/support/storage-server.mjs.
export S3_ENDPOINT="${E2E_S3_ENDPOINT:-http://localhost:${E2E_STORAGE_PORT:-3190}}" S3_BUCKET=e2e-photos S3_REGION=auto S3_FORCE_PATH_STYLE=true
export S3_ACCESS_KEY_ID=e2e-access-key S3_SECRET_ACCESS_KEY=e2e-secret-key
case "$DATABASE_URL" in *_e2e) ;; *) echo "Відмова: назва бази має закінчуватися на _e2e, бо база буде видалена." >&2; exit 1 ;; esac

bash scripts/reset-dev-db.sh
exec node .next/standalone/server.js
