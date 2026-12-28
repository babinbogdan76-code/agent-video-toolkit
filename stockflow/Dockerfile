# syntax=docker/dockerfile:1
# Образ StockFlow для Railway або будь-якого іншого хостингу контейнерів.
ARG NODE_IMAGE=node:24-bookworm-slim
# Версія інструментів резервного копіювання: не старіша за базу. Railway створює PostgreSQL 18.
ARG POSTGRES_IMAGE=postgres:18-bookworm

# ── pg_dump і pg_restore з власними бібліотеками, щоб не змішувати їх із системними ──
FROM ${POSTGRES_IMAGE} AS postgres
RUN mkdir -p /client/lib \
  && cp "$(pg_config --bindir)/pg_dump" "$(pg_config --bindir)/pg_restore" /client/ \
  && ldd /client/pg_dump /client/pg_restore | awk '$3 ~ /^\// { print $3 }' | sort -u \
     | grep -vE '/(libc|libm|libresolv|libpthread|libdl|librt)\.so' | xargs -I{} cp -L {} /client/lib/ \
  && for tool in pg_dump pg_restore; do \
       printf '#!/bin/sh\nLD_LIBRARY_PATH=/opt/postgres/lib exec /opt/postgres/%s "$@"\n' "$tool" > "/usr/local/bin/$tool"; chmod +x "/usr/local/bin/$tool"; \
     done

# ── Основа: інструменту міграцій Prisma потрібна бібліотека OpenSSL, а у slim-образі її немає ──
FROM ${NODE_IMAGE} AS base
RUN command -v openssl > /dev/null || (apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*)

# ── Залежності: шар не змінюється, доки не змінилися package-lock.json і схема бази ──
FROM base AS deps
WORKDIR /app
ENV CI=1 NEXT_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1
COPY package.json package-lock.json .npmrc prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci --no-audit

# ── Збірка. Секрети тут не потрібні: застосунок читає їх лише під час роботи ──
FROM deps AS build
COPY . .
# Номер версії розрізняє збірки, щоб відкритий застосунок помітив оновлення.
ARG RAILWAY_GIT_COMMIT_SHA=""
ENV RAILWAY_GIT_COMMIT_SHA=$RAILWAY_GIT_COMMIT_SHA
RUN npx prisma generate && npm run build && node scripts/bundle-migrator.ts /migrate

# ── Робочий образ: самостійна збірка, інструмент міграцій і резервне копіювання ──
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
# Проксі Railway закриває неактивне з'єднання через 60 секунд, а Node.js зробив би це через 5. Тоді запит, що потрапив саме
# в мить закриття, завершувався б помилкою 502. Тому застосунок має чекати довше за проксі.
ENV KEEP_ALIVE_TIMEOUT=65000
# Звільнену пам'ять відразу повертати системі. Без цього після великих фото й файлів Excel процес тримає зайві 300 МБ, а
# Railway бере плату саме за зайняту пам'ять.
ENV MALLOC_TRIM_THRESHOLD_=131072
COPY --from=build /app/.next/standalone ./
COPY --from=build /migrate ./migrate
COPY --from=postgres /client /opt/postgres
COPY --from=postgres /usr/local/bin/pg_dump /usr/local/bin/pg_restore /usr/local/bin/
# Копія, яку відновлюють із контейнера, тимчасово лежить тут: решта файлів образу лише для читання.
ENV BACKUP_DIR=/tmp/backups
# Перевіряємо ще під час збірки, що інструменти міграцій і резервного копіювання запускаються у цьому образі.
RUN cd migrate && CHECKPOINT_DISABLE=1 node node_modules/prisma/build/index.js --version > /dev/null && pg_dump --version && pg_restore --version
USER node
EXPOSE 3000
CMD ["node", "server.js"]
