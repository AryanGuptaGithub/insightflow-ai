import { Queue } from "bullmq";
import { env } from "../config/env";


export const INGESTION_QUEUE = "ingestion";

export type IngestionJobData = { ingestionJobId: string };

const url = new URL(env.REDIS_URL);

export const ingestionQueue = new Queue<IngestionJobData>(INGESTION_QUEUE, {
    connection: { host: url.hostname, port: Number(url.port) || 6379 },
    defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
    },
});

