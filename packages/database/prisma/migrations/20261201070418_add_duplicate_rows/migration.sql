-- AlterTable
ALTER TABLE "ingestion_jobs" ADD COLUMN     "duplicate_rows" INTEGER NOT NULL DEFAULT 0;
