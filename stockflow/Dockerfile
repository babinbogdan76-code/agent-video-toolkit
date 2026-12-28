# syntax=docker/dockerfile:1
# Образ StockFlow для Railway або будь-якого іншого хостингу контейнерів.
ARG NODE_IMAGE=node:24-bookworm-slim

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

# ── Робочий образ: лише самостійна збірка та інструмент міграцій ──
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /migrate ./migrate
# Перевіряємо ще під час збірки, що інструмент міграцій запускається у цьому образі.
RUN cd migrate && CHECKPOINT_DISABLE=1 node node_modules/prisma/build/index.js --version > /dev/null
USER node
EXPOSE 3000
CMD ["node", "server.js"]
