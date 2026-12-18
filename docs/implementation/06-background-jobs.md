# 06: Background Jobs (BullMQ Worker)

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** 🟡 Implemented, but **untested**: there are no tests for `worker.ts` or `csv.processor.ts`. Retry and failure semantics were checked against the BullMQ 6.7.10 source. Known risks: the async `failed` handler can crash the worker; duplicate counts are wrong after partial retries; the failure reason isn't saved to PostgreSQL; there's no env validation or structured logging in the worker.
>
> Background reading: [concepts/redis-and-bullmq.md](../concepts/redis-and-bullmq.md), [concepts/idempotency-and-deduplication.md](../concepts/idempotency-and-deduplication.md)

## 1. What problem does this feature solve?

Parsing and inserting thousands of rows takes time and can fail temporarily: a database hiccup, MinIO briefly unavailable. Doing that inside an HTTP request makes the user wait and loses the work on failure. A **background worker** does the processing separately, retries temporary failures automatically, and records the outcome.

## 2. Why is this feature needed?

The upload endpoint returns 202 immediately. *Something* has to do the actual ingestion. That something has to survive restarts (jobs live in Redis, not in memory) and has to tolerate running the same job twice.

## 3. Fundamental concepts (beginner level)

- **Queue:** a to-do list of jobs. **Producers** add jobs (the API); **consumers/workers** take them (the worker process).
- **Message broker:** the system that stores the queue. Here **Redis**, an in-memory data store, used through **BullMQ**.
- **Job states (BullMQ):** `waiting` → `active` (a worker has it) → `completed` or `failed`. Failed jobs with attempts left go to `delayed`, then back to `waiting`.
- **Attempts and backoff:** with `attempts: 3`, a job is tried up to three times. **Exponential backoff** waits longer each time, so a struggling dependency gets breathing room.
- **At-least-once delivery:** a job can run **more than once**, for example when a worker crashes mid-job and the job is detected as **stalled** and handed out again. "Exactly once" isn't something a queue can promise.
- **Idempotency:** running the job twice must leave the same result as running it once. See the concept doc.
- **Concurrency:** how many jobs one worker process runs at the same time.
- **Graceful shutdown:** on a stop signal, finish or release current jobs and close connections before exiting.

## 4. How it works in InsightFlow AI

- **Producer:** [ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) creates `new Queue("ingestion")` with `attempts: 3`, exponential backoff starting at 5 s, `removeOnComplete: 1000`, `removeOnFail: 5000`.
- **Consumer:** [worker.ts](../../apps/worker/src/worker.ts) creates `new Worker("ingestion", processor, { concurrency: 2 })`.
- **Job payload:** `{ ingestionJobId }` only.
- **Processor:** [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts), `processCsvJob(id)`.
- **Final failure:** a `failed` event listener marks the database job `FAILED` once attempts are exhausted.
- **Retry timing (verified in the BullMQ source):** the delay is `2^(attemptsMade-1) × 5000 ms`, so the 2nd attempt runs ~5 s after the 1st fails, and the 3rd ~10 s after the 2nd.
- **Stalled jobs:** BullMQ worker defaults (verified in the source): `lockDuration: 30000`, `stalledInterval: 30000`, `maxStalledCount: 1`. A job whose worker died is re-delivered after its lock expires.

## 5. Actual source file paths

| File | Role |
|---|---|
| [apps/api/src/queues/ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) | Queue name, payload type, default job options |
| [apps/worker/src/worker.ts](../../apps/worker/src/worker.ts) | Worker setup, `failed` handler, shutdown |
| [apps/worker/src/processors/csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) | The job's actual work |
| [apps/worker/src/services/normalize.ts](../../apps/worker/src/services/normalize.ts) | Per-row normalization ([07](07-data-normalization.md)) |
| [apps/worker/package.json](../../apps/worker/package.json) | `dev`: `tsx watch --env-file=../../.env src/worker.ts` |

## 6. Important functions and responsibilities

| Name | Responsibility |
|---|---|
| `ingestionQueue` (API) | Adds `process-csv` jobs with retry defaults |
| `Worker<{ ingestionJobId }>` | Pulls jobs from Redis, runs up to 2 at a time |
| `processCsvJob(ingestionJobId)` | Load job → PROCESSING → fetch file → parse → normalize → batch insert → COMPLETED + counters |
| `flush()` (inside the processor) | `createMany({ data: batch, skipDuplicates: true })`; adds the inserted count |
| `worker.on("failed", …)` | After the **final** attempt, sets the database status to `FAILED` |
| `shutdown(signal)` | `worker.close()`, then `prisma.$disconnect()`, then `process.exit(0)` |

## 7. Step-by-step execution flow

1. The worker process starts (`pnpm --filter @insightflow/worker dev`). It reads `REDIS_URL` and connects to Redis using **host and port only**.
2. BullMQ hands it a job → `processCsvJob(job.data.ingestionJobId)`.
3. `findUnique` the ingestion job. Missing → throw (it will be retried). Already `COMPLETED` → **return early** (idempotency guard).
4. Set the status to `PROCESSING`.
5. `GetObject(fileKey)` from MinIO → whole file as a UTF-8 string.
6. Parse with `columns, skip_empty_lines, bom, trim, relax_column_count`.
7. For each row: `normalizeRow(raw, mapping)`. `null` → `failed++`; otherwise `valid++` and add to the batch. Flush every 500 rows.
8. Final flush, then update the job: `COMPLETED`, `totalRows`, `processedRows` (= rows actually inserted), `failedRows`, `duplicateRows = valid - processed`, `completedAt`.
9. If any step throws, BullMQ records the failure. It schedules a retry (5 s, then 10 s) or, after the 3rd failure, moves the job to `failed`. **The `failed` event fires after every failed attempt**, so the handler checks whether this was the last one.

```mermaid
flowchart TD
    start(["job delivered"]) --> load{"job row exists?"}
    load -- no --> throw1["throw → BullMQ failure"]
    load -- yes --> done{"status COMPLETED?"}
    done -- yes --> ret(["return (idempotent)"])
    done -- no --> proc["status = PROCESSING"] --> s3["GetObject from MinIO"] --> parse["parse CSV"] --> loop["normalize rows<br/>batch insert 500 at a time<br/>ON CONFLICT DO NOTHING"] --> fin["status = COMPLETED + counters"]
    s3 -. error .-> throw2["throw → BullMQ failure"]
    loop -. error .-> throw2
    throw1 --> retry{"attemptsMade < 3?"}
    throw2 --> retry
    retry -- yes --> delayed["delayed 5 s / 10 s → re-run"]
    retry -- no --> failed["'failed' handler → DB status FAILED"]
```

## 8. Important code snippets

**Worker and final-failure handler** ([worker.ts](../../apps/worker/src/worker.ts)):

```ts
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
```

Why `attemptsMade >= attempts` works: in BullMQ 6.7.10, `moveToFailed` increments `attemptsMade` **before** the worker emits `failed`. On the third failure, `attemptsMade === 3`.

**Graceful shutdown**:

```ts
async function shutdown(signal: string): Promise<void> {
   console.log(`received ${signal}, shutting down`);
   await worker.close();
   await prisma.$disconnect();
   process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
```

**Idempotent start and batched insert** ([csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts)):

```ts
const job = await prisma.ingestionJob.findUnique({ where: { id: ingestionJobId } });
if (!job) throw new Error(`Ingestion job ${ingestionJobId} not found`);
if (job.status === "COMPLETED") return; // idempotent on retries

const flush = async () => {
  if (batch.length === 0) return;
  const res = await prisma.feedback.createMany({ data: batch, skipDuplicates: true });
  processed += res.count;
  batch = [];
};
```

## 9. Technical decisions and why they were made

| Decision | Reason |
|---|---|
| BullMQ on Redis | Mature Node.js queue with retries, backoff, delayed jobs and stalled-job recovery built in; Redis was already in the stack |
| A separate worker process | Heavy CPU/IO work doesn't slow down API responses; each can be scaled and restarted independently |
| Payload = job id only | The database is the source of truth; retries always read the current state |
| `jobId` = database id | De-duplicates accidental double-enqueues of the same job |
| 3 attempts with exponential backoff | Rides out short outages without hammering a struggling dependency |
| Early return if COMPLETED | A duplicate delivery after success does nothing |
| `skipDuplicates` (`ON CONFLICT DO NOTHING`) | Re-inserting rows is harmless, which makes retries safe for **data** |
| Batches of 500 | Fewer round trips than per-row inserts; bounded statement size |
| Concurrency 2 | Conservative: a few files in parallel without overloading the database (no documented benchmark) |
| `removeOnComplete: 1000`, `removeOnFail: 5000` | Keeps Redis memory bounded while leaving recent history for debugging |

## 10. Alternative approaches and trade-offs

| Alternative | Trade-off |
|---|---|
| In-process background work (`setImmediate`, promises) | No extra infrastructure; lost on crash, no retries, competes with HTTP traffic |
| PostgreSQL-backed queue (pg-boss, Graphile Worker) | One less moving part, and jobs can be enqueued **in the same transaction** as the job row (no outbox needed); lower throughput than Redis |
| Managed queue (SQS, Cloud Tasks) | No Redis to operate; vendor-specific, harder to run locally |
| Kafka | A log for event streaming at large scale; overkill for job processing here |
| Database job status updated inside the BullMQ job | Done today. An alternative is to derive status from BullMQ events, but then the database isn't the source of truth. |

## 11. Failure scenarios and edge cases

| Scenario | What happens (🔍 = reasoned from code, not reproduced) |
|---|---|
| Worker crashes mid-file | Lock expires → job re-delivered (stalled). Already-inserted rows are skipped as duplicates. Data is correct, **counters are not** (next row). |
| **Partial insert, then failure, then retry** | 🔍 Rows inserted by the earlier attempt now conflict with **themselves**. They're counted in `duplicateRows` instead of `processedRows`. Example: 1,200 valid rows; attempt 1 inserts 1,000 and fails; attempt 2 inserts 200, so it reports `processed=200, duplicate=1000`. |
| **Workspace deleted while its job is queued** | 🔍 The job row is cascaded away → each attempt throws "not found" → on the final failure, the `failed` handler calls `prisma.ingestionJob.update` on a missing row → it throws P2025 **inside an async event listener with no try/catch** → unhandled promise rejection → on Node 15+ the **worker process exits**. |
| `REDIS_URL` has a password, a db index or `rediss://` | Ignored: only host and port are used, so it would fail against a secured Redis |
| Missing `REDIS_URL` | `new URL(undefined!)` throws `TypeError` at startup. There's no friendly validation like the API has. |
| `job.mapping` is null (possible for rows created before the mapping column existed) | `normalizeRow` reads `m.content` → `TypeError` → retried 3× → FAILED |
| Job stays `PROCESSING` between attempts | Clients can't tell "running" from "waiting to retry" |
| Why did it fail? | BullMQ stores `failedReason` and the stack trace **in Redis**; PostgreSQL only gets `FAILED`. Users can't see the reason through the API. |
| Retry via the API | `reset` sets `PENDING` but **doesn't reset counters**; stale numbers are visible until completion |

## 12. Security considerations

- The worker trusts `job.data.ingestionJobId` and loads everything else from the database, so a forged message can only point at an existing job.
- Database writes use the job's own `workspaceId`, `dataSourceId` and `ingestionJobId`, so a row can't land in another tenant's workspace.
- Credentials come from the environment. The worker uses `!` non-null assertions instead of validated config.
- No rows' content is logged (only job ids and error messages).

## 13. Testing approach

- **Existing:** none for the worker loop. The normalization functions it uses have 9 unit tests ([07](07-data-normalization.md)). API tests mock the queue.
- **Recommended (not implemented):**
  - Unit-test `processCsvJob` with Prisma and S3 replaced by fakes or a test database: COMPLETED short-circuit; counters for valid/empty/duplicate rows; batches over 500; a failure mid-way followed by a retry (this exposes the counting bug).
  - Test the `failed` handler with a missing job row.
  - One end-to-end test: real Redis + MinIO + worker, upload → poll until COMPLETED.

## 14. Common interview questions

1. *Why use a queue for CSV processing?* Fast responses, automatic retries, survives restarts, scales separately from the API.
2. *What delivery guarantee does BullMQ give?* At-least-once. Jobs can run twice, so the processor must be idempotent.
3. *How is your processor idempotent?* An early return if the job is COMPLETED, plus `ON CONFLICT DO NOTHING` on a unique content hash, so re-running never duplicates data.
4. *How do retries work here?* 3 attempts, exponential backoff of 5 s then 10 s. After the last failure, an event handler marks the job FAILED in PostgreSQL. Users can then retry manually.
5. *What happens on shutdown?* SIGTERM → `worker.close()` lets active jobs finish → disconnect Prisma → exit.

## 15. Advanced follow-up questions

- *Fix the duplicate counter after retries.* At completion, compute `processedRows = COUNT(*) FROM feedback WHERE ingestion_job_id = $id` instead of summing per-attempt insert counts. Or persist progress per batch and resume from it.
- *Make the `failed` handler safe.* Wrap it in try/catch, use `updateMany` (which doesn't throw when nothing matches), and add a process-level `unhandledRejection` logger. Throw BullMQ's `UnrecoverableError` for "job not found", so it isn't retried pointlessly. Note: then `attemptsMade < attempts`, and the handler's condition needs updating.
- *How would you scale to many large files?* More worker processes; a streaming parser; `COPY` into a staging table followed by `INSERT … SELECT … ON CONFLICT`; progress updates per batch; per-tenant fairness (BullMQ groups, rate limits).
- *How would you trigger AI analysis after ingestion?* When a job reaches COMPLETED, enqueue an `analysis` job (or a BullMQ flow with parent/child jobs) carrying the ingestion job id.
- *How do you monitor this?* Queue depth, failed count and processing duration as metrics; alert on growing `waiting` or `failed`; Bull Board or a similar UI.

## 16. Interview explanation (DRAFT: personalize before using)

> "Ingestion runs in a separate BullMQ worker. The API only enqueues the job id. The worker loads the job from Postgres, downloads the CSV from MinIO, normalizes each row and inserts in batches of 500 with `ON CONFLICT DO NOTHING`. Jobs get three attempts with exponential backoff, and when the last attempt fails, a `failed` event handler marks the job FAILED in Postgres so the user can retry it. Because BullMQ is at-least-once, I made the processor idempotent: it skips completed jobs, and the unique content hash means re-inserting rows is harmless. Being honest about gaps: the worker has no tests yet; the row counters can be wrong after a retry of a partially processed file; and the failure handler should be wrapped in try/catch so a deleted job row can't crash the process."
