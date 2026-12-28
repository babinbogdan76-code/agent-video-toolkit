-- Журнал резервних копій усієї бази. Прав для ролі stockflow_app тут навмисно немає: копія охоплює всі організації.

-- CreateEnum
CREATE TYPE "BackupStatus" AS ENUM ('RUNNING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "backups" (
    "id" UUID NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'RUNNING',
    "storage_key" TEXT NOT NULL,
    "requested_by" UUID,
    "size_bytes" BIGINT,
    "error" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backups_started_at_idx" ON "backups"("started_at");

-- AddForeignKey
ALTER TABLE "backups" ADD CONSTRAINT "backups_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Одночасно створюється лише одна копія, навіть якщо застосунок працює у кількох екземплярах.
CREATE UNIQUE INDEX "backups_one_running_key" ON "backups" ((true)) WHERE "status" = 'RUNNING';
