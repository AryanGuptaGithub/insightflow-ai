
import { parse } from "csv-parse/sync";
import { AppError } from "../../utils/errors";

import { randomUUID } from "node:crypto";
import { prisma } from "@insightflow/database";
import { columnMappingSchema } from "@insightflow/shared";
import { storage } from "../../storage/storage";
import { ingestionQueue } from "../../queues/ingestion.queue";

import { isUuid } from "../../utils/uuid";
import { notFound } from "../../utils/errors";
import { ingestionRepository } from "./ingestion.repository";


const toPublicJob = (j: {
  id: string; 
  status: string; 
  totalRows: number; 
  processedRows: number;
  failedRows: number; 
  duplicateRows: number;
  createdAt: Date; 
  completedAt: Date | null;
  
}) => ({
  id: j.id,
  status: j.status,
  totalRows: j.totalRows,
  processedRows: j.processedRows,
  failedRows: j.failedRows,
  duplicateRows: j.duplicateRows,
  createdAt: j.createdAt,
  completedAt: j.completedAt,
  
});

export const ingestionService = {
    preview(buffer: Buffer){
        let rows: Record<string, string>[];
        try{
            rows = parse(buffer, { columns: true, skip_empty_lines: true, bom: true, trim: true, to: 6 }); 
        } catch {
            throw new AppError(422, "INVALID_CSV", "File could not be parsed as CSV");
        }
        if(rows.length === 0) throw new AppError(422, "EMPTY_CSV", "CSV has no data rows");
        return { headers: Object.keys(rows[0]!), sampleRows: rows.slice(0, 5) };
    },

    
    async upload(input: {
    workspaceId: string;
    userId: string;
    fileName: string;
    buffer: Buffer;
    mappingRaw: unknown;
  }) {
    let mappingJson: unknown;
    try {
      mappingJson = typeof input.mappingRaw === "string" ? JSON.parse(input.mappingRaw) : undefined;
    } catch {
      throw new AppError(422, "INVALID_MAPPING", "mapping must be valid JSON");
    }
    const parsed = columnMappingSchema.safeParse(mappingJson);
    if (!parsed.success) throw new AppError(422, "INVALID_MAPPING", "Invalid column mapping");

    const { headers } = ingestionService.preview(input.buffer);
    const missing = Object.values(parsed.data).filter((c): c is string => !!c && !headers.includes(c));
    if (missing.length) {
      throw new AppError(422, "UNKNOWN_COLUMN", `Columns not found in file: ${missing.join(", ")}`);
    }

    const fileKey = `workspaces/${input.workspaceId}/${randomUUID()}.csv`;
    await storage.put(fileKey, input.buffer, "text/csv");

    const job = await prisma.$transaction(async (tx) => {
      const source = await tx.dataSource.create({
        data: { workspaceId: input.workspaceId, name: input.fileName.slice(0, 100), sourceType: "CSV" },
      });
      return tx.ingestionJob.create({
        data: {
          workspaceId: input.workspaceId,
          dataSourceId: source.id,
          createdById: input.userId,
          fileKey,
          mapping: parsed.data,
        },
      });
    });

    await ingestionQueue.add("process-csv", { ingestionJobId: job.id }, { jobId: job.id });
    return { jobId: job.id, status: job.status };
  },




    async list(workspaceId: string, page: number, limit: number) {
    const [rows, total] = await ingestionRepository.list(workspaceId, (page - 1) * limit, limit);
    return { rows: rows.map(toPublicJob), meta: { page, limit, total } };
  },


  
  async get(jobId: string, workspaceId: string) {
    if (!isUuid(jobId)) throw notFound("Ingestion job not found");
    const job = await ingestionRepository.findInWorkspace(jobId, workspaceId);
    if (!job) throw notFound("Ingestion job not found");
    return toPublicJob(job);
  },



  async retry(jobId: string, workspaceId: string) {
    if (!isUuid(jobId)) throw notFound("Ingestion job not found");
    const job = await ingestionRepository.findInWorkspace(jobId, workspaceId);
    if (!job) throw notFound("Ingestion job not found");
    if (job.status !== "FAILED") {
      throw new AppError(409, "NOT_RETRYABLE", "Only failed jobs can be retried");
    }
    await ingestionRepository.reset(job.id);
    await ingestionQueue.add("process-csv", { ingestionJobId: job.id }, { jobId: `${job.id}-retry-${Date.now()}` });
    return { jobId: job.id, status: "PENDING" as const };
  },
};


