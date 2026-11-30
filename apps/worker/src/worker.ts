
import { Worker } from "bullmq";
import { prisma } from "@insightflow/database";
import { processCsvJob } from "./processors/csv.processor";


const url = new URL(process.env["REDIS_URL"]!);
const connection = { host: url.hostname, port: Number(url.port) || 6379 };

const worker = new Worker<{ ingestionJobId: string }>("ingestion",
    async (job) => processCsvJob(job.data.ingestionJobId),
    { connection, concurrency: 2},
);

worker.on("failed", async (job, err) => {
    console.error(`job ${job?.id} failed: ${err.message}`);
    if(job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        await prisma.ingestionJob.update({
            where: { id: job.data.ingestionJobId },
            data: { status: "FAILED", completedAt: new Date() },
        });
    }
});


console.log("InsightFlow Worker started");


async function shutdown(signal: string): Promise<void> {
   console.log(`received ${signal}, shutting down`);
   await worker.close();
   await prisma.$disconnect();
   process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

