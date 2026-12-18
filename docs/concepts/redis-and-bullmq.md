# Redis and BullMQ

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`. BullMQ facts were checked against the installed BullMQ **6.7.10** source.

## Redis in one minute

**Redis** is an in-memory key/value data store. Values can be strings, hashes, lists, sorted sets or streams. Operations are fast (all in RAM) and **atomic**, and Redis can run small Lua scripts atomically too. It can persist to disk (snapshots or an append-only file), but it's usually treated as a fast, mostly-durable store.

Common uses: caches, rate limiters, session stores, pub/sub and **job queues**. InsightFlow uses Redis **only as the BullMQ queue backend** (`redis:7-alpine` in [docker-compose.yml](../../docker-compose.yml), host port 6378 locally).

## BullMQ concepts

**BullMQ** is a Node.js job-queue library built on Redis. It stores each job as a Redis hash and keeps the job ids in lists and sorted sets per state, moving them atomically with Lua scripts.

| Concept | Meaning | In this project |
|---|---|---|
| **Queue** | the producer side; adds jobs | `new Queue("ingestion")` in [ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) |
| **Worker** | the consumer side; runs a processor function per job | `new Worker("ingestion", …)` in [worker.ts](../../apps/worker/src/worker.ts) |
| **Job** | name + data + options | name `"process-csv"`, data `{ ingestionJobId }` |
| **jobId** | unique id; adding an existing id is ignored | the database job id (first run) or `${id}-retry-${Date.now()}` (manual retry) |
| **attempts** | maximum tries | 3 |
| **backoff** | wait before a retry | exponential, 5000 ms base |
| **removeOnComplete / removeOnFail** | how many finished jobs to keep | 1000 / 5000 |
| **concurrency** | parallel jobs per worker | 2 |
| **events** | `completed`, `failed`, `stalled`, … | `failed` is used to mark the final failure in PostgreSQL |

### Job lifecycle

```mermaid
stateDiagram-v2
    [*] --> waiting: queue.add()
    waiting --> active: worker takes job (gets a lock)
    active --> completed: processor resolves
    active --> delayed: processor throws, attempts left (backoff)
    delayed --> waiting: backoff elapsed
    active --> failed: processor throws, no attempts left
    active --> waiting: lock expired (stalled), worker presumed dead
    completed --> [*]
    failed --> [*]
```

### Retry timing (verified in the source)

BullMQ's exponential backoff is `delay × 2^(attemptsMade − 1)`, evaluated with the attempt number of the retry. With `delay: 5000` and `attempts: 3`:

| Attempt | Starts |
|---|---|
| 1 | right away |
| 2 | ~5 s after attempt 1 fails |
| 3 | ~10 s after attempt 2 fails |
| — | after attempt 3 fails → `failed` state |

### When the `failed` event fires (verified in the source)

`Worker.handleFailed` calls `job.moveToFailed(...)`, which **increments `attemptsMade`** and then either schedules a retry or moves the job to `failed`. **After that, it always emits `failed`.** So the event fires on **every** failed attempt, not only the last. That's why InsightFlow's handler checks:

```ts
if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) { /* final failure → mark FAILED in Postgres */ }
```

### Stalled jobs

While a worker processes a job, it holds a **lock** that it keeps renewing. If the worker process dies, the lock expires. BullMQ's stalled-job checker notices and returns the job to `waiting`, so **another worker (or the restarted one) runs it again**. Defaults in 6.7.10: `lockDuration` 30 s, `stalledInterval` 30 s, `maxStalledCount` 1 (a job that stalls more than once is failed).

**Consequence:** delivery is **at-least-once**. Your processor must be **idempotent**. See [idempotency-and-deduplication.md](idempotency-and-deduplication.md).

## How InsightFlow uses it

```ts
// condensed from apps/api/src/queues/ingestion.queue.ts, ingestion.service.ts and apps/worker/src/worker.ts
// API: producer
export const ingestionQueue = new Queue<IngestionJobData>(INGESTION_QUEUE, {
    connection: { host: url.hostname, port: Number(url.port) || 6379 },
    defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 5000 },
                         removeOnComplete: 1000, removeOnFail: 5000 },
});
await ingestionQueue.add("process-csv", { ingestionJobId: job.id }, { jobId: job.id });

// Worker: consumer
const worker = new Worker<{ ingestionJobId: string }>("ingestion",
    async (job) => processCsvJob(job.data.ingestionJobId),
    { connection, concurrency: 2 });
```

Design points:
- **Small payload (claim check).** Only the id travels through Redis. Files are in MinIO; state is in PostgreSQL.
- **Deterministic jobId.** Prevents the same database job being enqueued twice by accident.
- **Manual retry needs a new jobId.** The original BullMQ job remains in the `failed` set (up to 5000 are kept), and an `add` with an existing id is ignored.
- **PostgreSQL is the source of truth for status.** BullMQ's state is the delivery mechanism; the API reads job status from PostgreSQL, not Redis.

## Known gaps in this project's Redis/BullMQ usage

| Gap | Effect |
|---|---|
| The connection uses only host and port from `REDIS_URL` (API and worker) | Password, username, db index and TLS (`rediss://`) are ignored. Fine locally, broken for most managed Redis. |
| The `failed` handler isn't wrapped in try/catch | 🔍 A database error inside it → unhandled rejection → the worker process can exit |
| BullMQ's `failedReason` isn't copied to PostgreSQL | Users only see `FAILED`, never why |
| No `UnrecoverableError` for permanent failures (e.g. job row deleted) | Pointless retries |
| No monitoring UI or metrics | Can't see queue depth or failure rates |
| No test touches a real queue | Producer/consumer integration is unverified by tests |

## Alternatives and when you'd choose them

| Option | Choose when |
|---|---|
| **pg-boss / Graphile Worker** (PostgreSQL-backed queues) | You want to enqueue in the **same transaction** as your database writes, with no extra infrastructure, at modest throughput |
| **AWS SQS / Google Cloud Tasks** | Managed, no Redis to run; fine if you're cloud-native |
| **RabbitMQ** | Complex routing (exchanges, topics), multiple languages |
| **Kafka** | High-throughput event streams, replayable logs, many consumers |
| **In-process async work** | Never for important work: lost on crash, no retries |

## Common interview questions

1. *Why put a queue between the API and the processing?* Fast responses, retries, survival across restarts, independent scaling.
2. *What delivery guarantee does BullMQ give?* At-least-once. Stalled jobs and retries can run a job again.
3. *How do retries work?* `attempts` + `backoff`. Failed attempts go to `delayed`, then back to `waiting`.
4. *What happens if the worker crashes mid-job?* The lock expires, the job is stalled and re-queued, and another worker runs it.
5. *Why store only the id in the job?* Small messages, a single source of truth, and retries always see the current state.

## Advanced follow-ups

- *How would you guarantee a job is enqueued if the database commit succeeds?* A transactional outbox or a database-native queue; Redis can't join a PostgreSQL transaction.
- *How would you prevent one tenant's huge uploads from starving others?* Per-tenant queues or BullMQ group/rate-limit features; lower priority for bulk jobs.
- *How do you scale workers?* Run more worker processes (horizontal scaling) or raise concurrency. Watch database connection limits, since each worker has a Prisma pool.
- *What if Redis loses data?* With persistence off, queued jobs vanish. A sweeper that re-enqueues stale `PENDING` database jobs is a safety net.
