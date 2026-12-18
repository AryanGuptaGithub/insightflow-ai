# System Overview

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).

## In one paragraph

InsightFlow AI is a **multi-tenant backend** for collecting customer feedback and, later, analysing it with AI. Right now it can do three things:

- **Identity and tenancy:** register and log in users; group them into organizations with roles; split each organization into workspaces.
- **CSV ingestion:** accept a CSV upload and process it **in the background**.
- **Storage:** save each feedback row normalized and de-duplicated in PostgreSQL.

The AI analysis, the web dashboard and vector search are **planned but not built**.

## Components

```mermaid
flowchart LR
    client["HTTP client<br/>(curl, Postman, tests;<br/>future Next.js app)"]

    subgraph runtime["Running processes"]
        api["apps/api<br/>Express 5 REST API"]
        worker["apps/worker<br/>BullMQ worker"]
    end

    subgraph infra["Docker Compose services"]
        pg[("PostgreSQL 17<br/>pgvector image")]
        redis[("Redis 7<br/>queue broker")]
        minio[("MinIO<br/>S3-compatible storage")]
    end

    client -- "JSON over HTTP<br/>Bearer token + refresh cookie" --> api
    api -- "Prisma (SQL)" --> pg
    api -- "PutObject (CSV file)" --> minio
    api -- "Queue.add({ ingestionJobId })" --> redis
    redis -- "job delivered" --> worker
    worker -- "GetObject (CSV file)" --> minio
    worker -- "Prisma (SQL):<br/>feedback rows, job status" --> pg

    web["apps/web (Next.js)<br/>NOT BUILT"]:::planned
    ai["AI providers<br/>NOT BUILT"]:::planned
    web -.-> api
    worker -.-> ai
    classDef planned stroke-dasharray: 5 5,color:#888;
```

| Component | Technology | Responsibility | Source | Local host port |
|---|---|---|---|---|
| API | Express 5.3, TypeScript, run with `tsx` | Authentication, tenancy rules, CRUD, upload intake, job status | [apps/api/src](../../apps/api/src) | `PORT` (default 4000) |
| Worker | BullMQ 6.7 `Worker` | Downloads CSV, normalizes rows, inserts feedback, updates job | [apps/worker/src](../../apps/worker/src) | none (no HTTP) |
| PostgreSQL | `pgvector/pgvector:pg17` | Source of truth for users, tenants, jobs, feedback | [schema.prisma](../../packages/database/prisma/schema.prisma) | `POSTGRES_PORT` (5433 in progress notes) |
| Redis | `redis:7-alpine` | Holds the BullMQ queue: waiting, active, delayed, failed jobs | [ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) | `REDIS_PORT` (6378 in progress notes) |
| MinIO | `minio/minio:latest` | Stores the raw uploaded CSV files | [storage.ts](../../apps/api/src/storage/storage.ts) | 9000 (API), 9001 (console) |

All three infrastructure services are defined in [docker-compose.yml](../../docker-compose.yml). PostgreSQL and Redis have health checks; MinIO does not.

## How the pieces talk to each other

**Key idea: the API and the worker never call each other directly.** They coordinate through shared infrastructure:

1. **PostgreSQL** holds the **state**. The `ingestion_jobs` row says what the job is and how far it got.
2. **Redis/BullMQ** holds the **work to do**. A message says "process job X", plus delivery and retry bookkeeping.
3. **MinIO** holds the **large payload**, the CSV file itself.

The queue message contains only `{ ingestionJobId }`. It does not contain the file or the column mapping. The worker uses the id to load everything else from PostgreSQL and MinIO.

This is called the **claim-check pattern**: you put a small "ticket" on the queue and keep the heavy data in storage. It keeps Redis small, and PostgreSQL stays the single source of truth.

| Link | Protocol | Who starts it | Code |
|---|---|---|---|
| Client → API | HTTP/JSON, multipart for uploads | client | [app.ts](../../apps/api/src/app.ts) |
| API → PostgreSQL | SQL through Prisma with the `pg` driver adapter | API | [packages/database/src/index.ts](../../packages/database/src/index.ts) |
| API → MinIO | S3 `PutObject` | API (on upload) | [storage.ts](../../apps/api/src/storage/storage.ts) |
| API → Redis | BullMQ `Queue.add` | API (on upload and retry) | [ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) |
| Redis → Worker | BullMQ blocking fetch | worker | [worker.ts](../../apps/worker/src/worker.ts) |
| Worker → MinIO | S3 `GetObject` | worker | [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) |
| Worker → PostgreSQL | SQL through Prisma (`createMany`, `update`) | worker | [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) |

## The three main data flows

### 1. Authentication

The client calls `POST /api/v1/auth/login` and gets two things back:

- A short-lived **access token** (a JWT) in the JSON body.
- A long-lived **refresh token** in an HttpOnly cookie.

Every protected request sends `Authorization: Bearer <access token>`. When the access token expires, the client calls `POST /api/v1/auth/refresh`; the browser attaches the cookie automatically. See [02-authentication.md](../implementation/02-authentication.md).

### 2. Tenant-scoped requests

Every URL under `/api/v1/organizations/:id/...` passes through `authenticate`, `requireMembership` and often `requireRole` before the controller runs. Every database query also filters by the organization or workspace id. See [03-multi-tenancy.md](../implementation/03-multi-tenancy.md) and [request-lifecycle.md](request-lifecycle.md).

### 3. CSV ingestion (the most important flow)

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as API
    participant S as MinIO (S3)
    participant P as PostgreSQL
    participant R as Redis (BullMQ)
    participant W as Worker

    C->>A: POST .../ingestion/preview (CSV file)
    A-->>C: 200 { headers, sampleRows }
    Note over C: User picks which column is "content", "rating", etc.
    C->>A: POST .../ingestion/upload (file + mapping JSON)
    A->>A: validate mapping, check columns exist
    A->>S: PutObject workspaces/{wsId}/{uuid}.csv
    A->>P: transaction: INSERT data_sources + INSERT ingestion_jobs (PENDING)
    A->>R: add("process-csv", { ingestionJobId }, jobId = job id)
    A-->>C: 202 Accepted { jobId, status: "PENDING" }
    R->>W: deliver job
    W->>P: SELECT job, then UPDATE status = PROCESSING
    W->>S: GetObject(fileKey)
    W->>W: parse CSV, normalize rows, hash content
    loop batches of 500
        W->>P: INSERT feedback ... ON CONFLICT DO NOTHING
    end
    W->>P: UPDATE job: COMPLETED + row counts
    C->>A: GET .../ingestion/{jobId}
    A-->>C: 200 { status, totalRows, processedRows, failedRows, duplicateRows }
```

The API answers **202 Accepted** before processing starts, so the HTTP request stays fast even for large files. The client finds out the outcome by **polling** the job endpoint. Details: [05-csv-ingestion.md](../implementation/05-csv-ingestion.md), [06-background-jobs.md](../implementation/06-background-jobs.md), [07-data-normalization.md](../implementation/07-data-normalization.md).

## Where each kind of truth lives

| Question | Answered by |
|---|---|
| Who is this user, and which organizations can they see? | PostgreSQL (`users`, `organization_members`) |
| Is this access token valid? | The token itself: signature and expiry checked with the shared secret. No database lookup. |
| Is this refresh token valid? | PostgreSQL (`refresh_tokens`, stored as a SHA-256 hash) |
| What is the status of ingestion job X? | PostgreSQL (`ingestion_jobs.status` and its counters) |
| Will job X be retried, and why did the last attempt fail? | Redis (BullMQ keeps `attemptsMade`, `failedReason`, stack trace). ⚠️ The failure reason is **not** copied to PostgreSQL. |
| Where is the original file? | MinIO (`ingestion_jobs.file_key` points to it) |

## Properties of the current design

- **Stateless API.** No sessions live in memory: access tokens are self-contained, and everything else is in PostgreSQL or Redis. In principle you could run several API instances behind a load balancer. This hasn't been tried, and there are no deployment files yet.
- **Bounded work per request.** Uploads are capped at 5 MB and held in memory. Heavy work goes to the worker.
- **At-least-once processing.** BullMQ can deliver a job more than once (retries, crashed workers). The worker is written to tolerate this: it returns early for COMPLETED jobs, and duplicate rows are skipped. There is a counting flaw on retries, covered in [07-data-normalization.md](../implementation/07-data-normalization.md#11-failure-scenarios-and-edge-cases).
- **Isolation in application code.** Tenants share the same tables. Isolation comes from query filters and middleware. Database-level Row-Level Security is deferred to Phase 6 ([ADR 0001](../adr/0001-defer-rls.md)).

## Not built yet

| Planned piece | Current state |
|---|---|
| Next.js frontend (`apps/web`) | ❌ No folder, no dependency. Deferred to Phase 5. |
| AI analysis (`packages/ai`) | ❌ The package exists but contains only `export {};` |
| Vector search (pgvector) | ❌ The Docker image supports it, but no migration runs `CREATE EXTENSION vector`. No vector columns. |
| Row-Level Security | ❌ Deferred to Phase 6 ([ADR 0001](../adr/0001-defer-rls.md)) |
| Production build and deployment | ❌ No build or start scripts, no Dockerfiles for api/worker, no CI |

## Read next

- [monorepo-architecture.md](monorepo-architecture.md): how the code is split into packages.
- [request-lifecycle.md](request-lifecycle.md): what happens inside the API for one request.
- [database-design.md](database-design.md): tables, relationships and constraints.
