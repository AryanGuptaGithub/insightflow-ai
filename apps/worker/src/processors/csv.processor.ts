import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { parse } from "csv-parse/sync";
import { prisma, type Prisma  } from "@insightflow/database";
import { normalizeRow, type ColumnMapping } from "../services/normalize";

const s3 = new S3Client({
  region: process.env["S3_REGION"] ?? "us-east-1",
  endpoint: process.env["S3_ENDPOINT"],
  forcePathStyle: Boolean(process.env["S3_ENDPOINT"]),
  credentials: {
    accessKeyId: process.env["S3_ACCESS_KEY"]!,
    secretAccessKey: process.env["S3_SECRET_KEY"]!,
  },
});

const BATCH = 500;





export async function processCsvJob(ingestionJobId: string): Promise<void> {
  const job = await prisma.ingestionJob.findUnique({ where: { id: ingestionJobId } });
  if (!job) throw new Error(`Ingestion job ${ingestionJobId} not found`);
  if (job.status === "COMPLETED") return; // idempotent on retries

  await prisma.ingestionJob.update({ where: { id: job.id }, data: { status: "PROCESSING" } });

  const obj = await s3.send(
    new GetObjectCommand({ Bucket: process.env["S3_BUCKET"]!, Key: job.fileKey }),
  );
  const text = await obj.Body!.transformToString("utf-8");
  const rows: Record<string, string>[] = parse(text, {
    columns: true, skip_empty_lines: true, bom: true, trim: true, relax_column_count: true,
  });

  const mapping = job.mapping as ColumnMapping;
    let failed = 0;
    let processed = 0;
    let valid = 0;
    let batch: Prisma.FeedbackCreateManyInput[] = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const res = await prisma.feedback.createMany({ data: batch, skipDuplicates: true });
    processed += res.count;
    batch = [];
  };

  for (const raw of rows) {
    const n = normalizeRow(raw, mapping);
    if (!n) { failed++; continue; }
    valid++;
    batch.push({
      workspaceId: job.workspaceId,
      dataSourceId: job.dataSourceId,
      ingestionJobId: job.id,
      ...n,
    });
    if (batch.length >= BATCH) await flush();
  }
  await flush();

  await prisma.ingestionJob.update({
    where: { id: job.id },
    data: {
      status: "COMPLETED",
      totalRows: rows.length,
      processedRows: processed,
      failedRows: failed,
      duplicateRows: valid - processed,
      completedAt: new Date(),
    },
  });
}