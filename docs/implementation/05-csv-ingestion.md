# 05: CSV Ingestion (API side)

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** ✅ Preview, upload with column mapping, object storage, job creation, enqueueing, and job list/get/retry are implemented and tested (18 tests, with S3 and the queue mocked). 🟡 Gaps: the S3 → database → queue steps aren't atomic (orphan files, jobs stuck PENDING); no failure reason; no progress; no read API for the resulting feedback; no MinIO bucket bootstrap.
>
> The worker side is covered in [06-background-jobs.md](06-background-jobs.md) and [07-data-normalization.md](07-data-normalization.md).

## 1. What problem does this feature solve?

Customers already have feedback in spreadsheets, exported from Zendesk, survey tools or app stores. Every export has different column names. One file calls the text column "feedback", another "comment", another "Review Body". Ingestion gets that data into a **single normalized table**: reliably, per workspace, without blocking the user while thousands of rows are processed.

## 2. Why is this feature needed?

It's the entry point for all data. AI analysis (Phase 3+) can only analyse what ingestion stored. It's also the first feature that spans **every** piece of infrastructure: HTTP, object storage, database, queue and worker.

## 3. Fundamental concepts (beginner level)

- **CSV:** plain text rows with comma-separated values. The first row is usually a **header** naming the columns. Quirks: quoted fields containing commas, a **BOM** (invisible marker bytes at the start of files saved by Excel), blank lines, ragged rows.
- **multipart/form-data:** the HTTP body format browsers use to upload files alongside text fields. **multer** parses it in Express.
- **Object storage (S3/MinIO):** stores files ("objects") under keys like `workspaces/<id>/<uuid>.csv`. It's cheaper and more scalable than putting files in the database. **MinIO** is an S3-compatible server you run locally.
- **Column mapping:** the user tells the system which CSV column holds the feedback text, rating, date, and so on.
- **Asynchronous processing + 202 Accepted:** the API records the request, hands the heavy work to a background worker, and replies "accepted, check back later". The client **polls** the job status.
- **Claim check:** the queue message carries only the job id; the data lives in the database and in storage.

## 4. How it works in InsightFlow AI

Two-step user flow: **preview, then upload**.

| Method & path (under `/api/v1/organizations/:id/workspaces/:workspaceId`) | Role | Result |
|---|---|---|
| `POST /ingestion/preview` (multipart `file`) | OWNER, ADMIN, MEMBER | 200 `{ headers, sampleRows }` (up to 5 rows) |
| `POST /ingestion/upload` (multipart `file` + `mapping` JSON string) | OWNER, ADMIN, MEMBER | **202** `{ jobId, status: "PENDING" }` |
| `GET /ingestion?page=&limit=` | any member | 200, jobs newest first, `meta: { page, limit, total }`, limit capped at 50 |
| `GET /ingestion/:jobId` | any member | 200, job status and counters (no `fileKey`) |
| `POST /ingestion/:jobId/retry` | OWNER, ADMIN, MEMBER | **202**, only if the job is `FAILED`, otherwise 409 |

**Mapping format** (validated by `columnMappingSchema` in [packages/shared/src/ingestion.ts](../../packages/shared/src/ingestion.ts)):

```json
{ "content": "feedback", "externalId": "external_id", "customerId": "customer_id",
  "rating": "rating", "submittedAt": "date", "product": "product" }
```

`content` is required; the rest are optional. Each **value** is a header name from the CSV.

**Job status lifecycle:**

```mermaid
stateDiagram-v2
    [*] --> PENDING: upload (API)
    PENDING --> PROCESSING: worker picks it up
    PROCESSING --> PROCESSING: attempt failed, BullMQ retries (5 s, then 10 s)
    PROCESSING --> COMPLETED: all rows handled, counters written
    PROCESSING --> FAILED: 3rd attempt failed (worker 'failed' handler)
    FAILED --> PENDING: POST /retry (API)
    COMPLETED --> [*]
```

## 5. Actual source file paths

| File | Role |
|---|---|
| [middleware/upload.ts](../../apps/api/src/middleware/upload.ts) | multer config: memory storage, 5 MB, one file, `.csv` + MIME check |
| [ingestion.controller.ts](../../apps/api/src/modules/ingestion/ingestion.controller.ts) | Workspace check, file presence, pagination parsing |
| [ingestion.service.ts](../../apps/api/src/modules/ingestion/ingestion.service.ts) | `preview`, `upload`, `list`, `get`, `retry`, `toPublicJob` |
| [ingestion.repository.ts](../../apps/api/src/modules/ingestion/ingestion.repository.ts) | Paged list + count, find in workspace, reset |
| [storage/storage.ts](../../apps/api/src/storage/storage.ts) | S3 client (path-style for MinIO), `put`, `getText` |
| [queues/ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) | BullMQ `Queue` with retry defaults |
| [organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts) (lines 52–64) | Route registration |
| [ingestion.test.ts](../../apps/api/src/modules/ingestion/ingestion.test.ts) | Tests |

## 6. Important functions and responsibilities

| Function | Responsibility |
|---|---|
| `csvUpload` | Rejects non-CSV and oversize files *before* the controller runs; puts the file in `req.file.buffer` |
| `ingestionService.preview(buffer)` | Parses up to 6 records (verified: `to: 6` returns at most 6 data rows), returns headers + first 5 |
| `ingestionService.upload(...)` | Parse/validate mapping → check columns exist → S3 put → transaction (DataSource + IngestionJob) → enqueue |
| `ingestionService.retry(jobId, workspaceId)` | Only `FAILED` → reset to `PENDING` → enqueue with a **new** BullMQ job id |
| `toPublicJob(j)` | DTO: id, status, totalRows, processedRows, failedRows, duplicateRows, createdAt, completedAt |
| `storage.put(key, body, type)` | `PutObjectCommand` to `S3_BUCKET` |

## 7. Step-by-step execution flow (upload)

1. Middleware: authenticate → requireMembership → requireRole(OWNER/ADMIN/MEMBER) → `csvUpload`.
2. Controller: `workspacesService.get(workspaceId, organizationId)` → 404 if the workspace isn't in this organization. No file → 422 `NO_FILE`.
3. Service:
   1. `mapping` must be a string → `JSON.parse`, else 422 `INVALID_MAPPING`. A missing mapping also ends up as 422 `INVALID_MAPPING`.
   2. `columnMappingSchema.safeParse` fails → 422 `INVALID_MAPPING`.
   3. `preview(buffer)` → headers. Any mapped column not in the headers → 422 `UNKNOWN_COLUMN` listing them.
   4. Key = `workspaces/{workspaceId}/{randomUUID()}.csv` → `storage.put`.
   5. **Transaction:** create `DataSource { name: fileName (≤100 chars), sourceType: "CSV" }`, then `IngestionJob { fileKey, mapping, createdById, status: PENDING }`.
   6. `ingestionQueue.add("process-csv", { ingestionJobId: job.id }, { jobId: job.id })`.
4. Controller: `202 { jobId, status: "PENDING" }`.

```mermaid
sequenceDiagram
    autonumber
    participant Svc as ingestionService.upload
    participant S3 as MinIO
    participant DB as PostgreSQL
    participant Q as Redis/BullMQ
    Svc->>Svc: parse + validate mapping, check headers
    Svc->>S3: PutObject (step A)
    Svc->>DB: $transaction: DataSource + IngestionJob (step B)
    Svc->>Q: add(process-csv, jobId = job.id) (step C)
    Note over Svc,Q: A, B and C are three separate systems,<br/>with no shared transaction between them.
```

## 8. Important code snippets

**Upload guard rails** ([upload.ts](../../apps/api/src/middleware/upload.ts)):

```ts
export const csvUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
        const okName = file.originalname.toLowerCase().endsWith(".csv");
        const okType = ["text/csv", "application/vnd.ms-excel", "text/plain"].includes(file.mimetype);
        if(!okName || !okType){
            cb(new AppError(422, "INVALID_FILE", "Only .csv files are accepted"));
            return;
        }
        cb(null, true);
    },
}).single("file");
```

**Preview** ([ingestion.service.ts](../../apps/api/src/modules/ingestion/ingestion.service.ts)):

```ts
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
```

**Storage + transaction + enqueue** (same file; the `ingestionJob.create` data object is condensed onto one line):

```ts
const fileKey = `workspaces/${input.workspaceId}/${randomUUID()}.csv`;
await storage.put(fileKey, input.buffer, "text/csv");

const job = await prisma.$transaction(async (tx) => {
  const source = await tx.dataSource.create({
    data: { workspaceId: input.workspaceId, name: input.fileName.slice(0, 100), sourceType: "CSV" },
  });
  return tx.ingestionJob.create({
    data: { workspaceId: input.workspaceId, dataSourceId: source.id, createdById: input.userId, fileKey, mapping: parsed.data },
  });
});

await ingestionQueue.add("process-csv", { ingestionJobId: job.id }, { jobId: job.id });
return { jobId: job.id, status: job.status };
```

**Retry: a fresh BullMQ id is required**:

```ts
if (job.status !== "FAILED") {
  throw new AppError(409, "NOT_RETRYABLE", "Only failed jobs can be retried");
}
await ingestionRepository.reset(job.id);
await ingestionQueue.add("process-csv", { ingestionJobId: job.id }, { jobId: `${job.id}-retry-${Date.now()}` });
```

**Queue defaults** ([ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts)):

```ts
defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
},
```

## 9. Technical decisions and why they were made

| Decision | Reason |
|---|---|
| Preview before upload | The user sees real headers and sample rows and builds the mapping from them, instead of guessing column names |
| Mapping saved on the job row (`JSONB`) | The worker needs the exact mapping used for *this* upload, even if a future default changes |
| Server-generated S3 key | The user's filename never becomes part of a storage path, which prevents path tricks and collisions |
| `DataSource` + `IngestionJob` in one transaction | A job must never point to a missing source (and vice versa) |
| `jobId: job.id` when enqueueing | BullMQ ignores an `add` whose id already exists, which protects against double-enqueueing the same job |
| Retry uses `${id}-retry-${timestamp}` | **Likely reason** (inferred from BullMQ semantics): the original BullMQ job still exists in the failed set (`removeOnFail: 5000`), so re-adding the same id would be silently ignored |
| 202 Accepted + polling | Processing time grows with file size; HTTP requests should stay short |
| 5 MB, in-memory upload | Simple and safe to hold in RAM; the worker also reads the whole file into memory |
| `fileKey` hidden from responses | Internal storage layout isn't part of the API (tested) |

## 10. Alternative approaches and trade-offs

| Alternative | Trade-off |
|---|---|
| Browser uploads directly to S3 with a **presigned URL** | The API never holds the file, so much bigger files work; a more complex two-phase flow |
| Process the file synchronously in the request | Simplest; times out on large files, and failures can't be retried |
| Stream the parse (`csv-parse` stream API) instead of loading everything | Constant memory for huge files; more complex batching and error handling |
| Save mapping templates per workspace | Better user experience for repeat uploads; not built |
| **Transactional outbox** (write an "enqueue" row in the same database transaction; a relay pushes it to Redis) | Removes the database-commit-but-no-queue-message gap; more moving parts |

## 11. Failure scenarios and edge cases

**Partial-failure matrix for upload** (🔍 found by reading the code, not reproduced):

| Fails at | State left behind | Recoverable through the API? |
|---|---|---|
| A: S3 put | Nothing written; client gets 500 | Yes, upload again |
| B: database transaction | **Orphan object in MinIO**; client gets 500 | Yes, but the file leaks storage |
| C: queue add | **Job row stays PENDING forever**; client gets 500 even though the job exists | **No**: retry accepts only FAILED jobs |

Other edge cases:

| Case | Behaviour |
|---|---|
| Header-only CSV | 422 `EMPTY_CSV` (tested) |
| Non-CSV extension or MIME type | 422 `INVALID_FILE` (tested) |
| Over 5 MB | 413 `FILE_TOO_LARGE` (tested) |
| Formula cell such as `=SUM(A1:A2)` | Returned and stored **as plain text** (tested). See "CSV injection" below. |
| Duplicate header names (`a,a`) | csv-parse keeps the **last** column silently (verified) |
| Malformed rows after the first 6 | Preview doesn't see them. The worker parses with `relax_column_count: true`, so ragged rows are accepted there. Inconsistent strictness. |
| Double-click upload | Two jobs, two sources, two stored files. The second job's rows are counted as duplicates (row-level dedup protects the data, not the bookkeeping). |
| MinIO bucket missing | No code creates it; `PutObject` fails → 500. Setup must create the bucket (see [README](../../README.md)). |
| `page=abc` or `limit=1000` | Clamped to defaults: page ≥ 1; limit 1–50, default 20 |

## 12. Security considerations

- ✅ The role check happens **before** multer reads the file; VIEWERs are rejected without the upload being processed (tested: 403).
- ✅ Tenant check on the workspace (tested: another tenant's workspace → 404).
- ✅ The size limit protects memory; exactly one file per request.
- ✅ Storage keys are generated server-side; filenames are truncated and only stored as a display name.
- ⚠️ Extension and MIME checks are both **client-controlled** hints. The real validation is that parsing succeeds.
- ⚠️ **CSV/formula injection:** values like `=HYPERLINK(...)` are stored verbatim. Storing is fine. Any future **export to CSV or Excel** must escape cells starting with `=`, `+`, `-` or `@`.
- ⚠️ No malware scanning (low risk for text parsed as CSV, but worth stating).
- ⚠️ Memory: concurrent 5 MB uploads each hold a buffer in API memory. Rate limiting doesn't exist yet.

## 13. Testing approach

[ingestion.test.ts](../../apps/api/src/modules/ingestion/ingestion.test.ts) uses `vi.mock` to replace **S3** and the **queue** with fakes, so the tests need PostgreSQL but not MinIO:

```ts
vi.mock("../../storage/storage", () => ({
  storage: { put: vi.fn().mockResolvedValue(undefined), getText: vi.fn()},
}));
vi.mock("../../queues/ingestion.queue", () => ({
      ingestionQueue: { add: vi.fn().mockResolvedValue(undefined) },
      INGESTION_QUEUE: "ingestion",
}));
```

| Group | Tests |
|---|---|
| Preview (8) | headers + samples; non-CSV 422; header-only 422; no file 422; >5 MB 413; formula as text; VIEWER 403; other tenant 404 |
| Upload (4) | valid → 202 + PENDING job in the database; unknown column 422; missing mapping 422; other tenant 404 |
| Jobs (6) | newest first + `meta.total`; get hides `fileKey`; malformed/unknown id 404; other workspace's job 404; only FAILED can be retried (409 then 202 + PENDING); VIEWER can read but not retry |

**Not tested:** that `storage.put` and `queue.add` are called with the right arguments; failures of S3 or the queue; real MinIO; the worker.

## 14. Common interview questions

1. *Why return 202 instead of 201?* The resource (the job) exists, but the requested work hasn't happened yet. 202 says "accepted for processing".
2. *Why store the file in S3 instead of putting rows in the queue?* Queue messages should be small. The file can be re-read on retries, and storage is cheap and durable.
3. *How do you validate a CSV upload?* Size and type limits in middleware, a parse check, a mapping schema, mapped columns present in the headers, and tenant and role checks.
4. *How does the client learn the outcome?* It polls `GET /ingestion/:jobId`.

## 15. Advanced follow-up questions

- *What happens if Redis is down right after the database commit?* The job is stuck PENDING with no automatic recovery. Fix it with an outbox, a periodic sweeper that re-enqueues old PENDING jobs, or by allowing retry of stale PENDING jobs.
- *How would you support 1 GB files?* Presigned direct-to-S3 uploads, a streaming parser in the worker, batching with `COPY` or chunked inserts, progress updates per batch.
- *Make upload idempotent.* Accept an `Idempotency-Key` header; store key → jobId; return the same job on a repeated request.
- *Why is the counter update not enough for a progress bar?* The counters are written only at completion. A progress feature needs periodic updates (e.g. after each batch).

## 16. Interview explanation (DRAFT: personalize before using)

> "CSV ingestion is a two-step flow. First the user uploads the file to a preview endpoint that parses only the first few rows and returns the headers and samples. They use those to build a column mapping, for example 'the text is in the `comment` column'. Then they upload the file again with the mapping. The API validates the mapping against the actual headers, stores the file in S3 (MinIO locally) under a server-generated key, creates the data source and ingestion job in one database transaction, and puts only the job id on a BullMQ queue. It returns 202 Accepted and the client polls the job. A worker does the heavy parsing. One weakness I'm aware of: storage, database and queue aren't one atomic operation, so a Redis failure right after the commit can leave a job stuck in PENDING. A transactional outbox or a sweeper would fix that."
