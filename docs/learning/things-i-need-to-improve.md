# Things I Need to Improve

> Part of the [InsightFlow AI Engineering Handbook](README.md). Verified against commit `3e005e9` (2026-12-18).
>
> An honest list in two parts: **(A)** limitations of the current code, and **(B)** areas where the project doesn't yet give you hands-on evidence, which interviewers often probe. Knowing your gaps and having a plan for each is a strength in interviews. Markers: ✅ verified, 🔍 reasoned from code, 💡 suggested fix.

## Part A: limitations of the current implementation

### Critical (fix before building more on top of ingestion)

| # | Limitation | Evidence | 💡 Fix |
|---|---|---|---|
| A1 | The worker's async `failed` handler has no try/catch; a missing job row can crash the worker | 🔍 [worker.ts:15-23](../../apps/worker/src/worker.ts#L15-L23) | try/catch + `updateMany`; `UnrecoverableError` for permanent failures |
| A2 | `duplicateRows`/`processedRows` are wrong after a partial insert followed by a retry | 🔍 [csv.processor.ts:43-71](../../apps/worker/src/processors/csv.processor.ts#L43-L71) | Count `feedback` rows by `ingestion_job_id` at completion |
| A3 | Upload's S3 → database → queue steps aren't atomic; a failed enqueue leaves a job stuck `PENDING` that can't be retried | 🔍 [ingestion.service.ts:74-91](../../apps/api/src/modules/ingestion/ingestion.service.ts#L74-L91) | Sweeper, then a transactional outbox; allow retry of stale PENDING |
| A4 | The repository has **no git remote**; all history exists on one machine | ✅ `git remote -v` is empty | Push to a private remote |

### Important

| # | Limitation | Evidence | 💡 Fix |
|---|---|---|---|
| A5 | The worker has no tests (processor, failure handler, counters) | ✅ only `normalize.test.ts` exists | Processor tests with a test database + fake S3; one end-to-end test |
| A6 | Malformed `:userId` on member PATCH/DELETE → 500 | ✅ probe returned 500 `INTERNAL_ERROR` | `isUuid` check → 404, like every other id |
| A7 | Prisma errors aren't mapped (P2002 races → 500) | 🔍 [error-handler.ts](../../apps/api/src/middleware/error-handler.ts) | Map P2002 → 409, P2025 → 404 |
| A8 | No failure reason stored for jobs | ✅ no column; the reason exists only in Redis | `failure_reason` column, set in the `failed` handler |
| A9 | No progress while processing; counters reset only on completion | ✅ code | Per-batch updates; reset counters on retry |
| A10 | Worker config isn't validated (`process.env[...]!`), and job JSON is cast (`as ColumnMapping`) | ✅ code | Zod env schema in the worker; `columnMappingSchema.parse(job.mapping)` |
| A11 | Redis connection ignores password, db index and TLS (API and worker) | ✅ code | Pass the URL to ioredis directly, or parse all parts |
| A12 | No rate limiting; open CORS | ✅ code | `express-rate-limit` (or Redis-backed) on auth; an explicit CORS origin + credentials |
| A13 | Concurrency races: two owners demoting each other; concurrent refresh | 🔍 code | Row locks / SERIALIZABLE; conditional UPDATE for token rotation |
| A14 | No read API for ingested feedback | ✅ routes | `GET .../feedback` with filters and cursor pagination |
| A15 | No update/delete organization endpoints (progress.md previously claimed "CRUD") | ✅ routes | Add them, with owner-only rules and cascade awareness |
| A16 | Workspace delete leaves MinIO files and in-flight jobs behind | 🔍 code | Async cleanup job; block delete while jobs are active |

### Technical debt

- `pino-http` not wired to the configured logger; redaction typo `cokkie`; `console.error` in the error handler.
- Unused imports (`logger`, `timeStamp` in `app.ts`) and an unused `actorRole` parameter.
- UUID regex duplicated three times; S3 client duplicated in api and worker; `ColumnMapping` duplicated in the worker.
- Inconsistent strings: `"LAST OWNER"` code, "retrived", GET workspace says "Workspace updated", `'file field` missing a quote.
- `ingestionsJobs` relation name; migration folder `…_add_job_mappingpnpm`.
- Preview parses strictly; the worker uses `relax_column_count` (inconsistent).
- Date parsing is ambiguous (`12/10/2026` → December 10); no Unicode normalization before hashing.
- No build/start scripts, Dockerfiles, CI, linter or coverage tooling; `infrastructure/` is empty.
- Duplicate test name and an `Authorzation` typo in `auth.test.ts`.
- `ioredis` listed as an API dependency but never imported.
- Expired refresh tokens are never cleaned up.

## Part B: areas the project doesn't yet demonstrate

These topics appear in senior interviews. The project **touches** them but doesn't yet give you **hands-on evidence**. Be ready to discuss them conceptually, and say clearly that they're not yet implemented.

| Area | What's missing in the project | What to be able to discuss |
|---|---|---|
| **Production deployment** | No build, containers or CI/CD | Bundling a TS monorepo; Dockerfiles; health vs readiness probes; zero-downtime migrations |
| **Observability** | Logs only; no metrics, traces or alerts | RED metrics (rate, errors, duration); queue depth alerts; correlation ids across API and worker |
| **Performance and load** | No load tests or benchmarks | How you'd load-test upload and ingestion; where the bottlenecks are (see deep dive 7) |
| **Database operations** | No RLS, backups or connection pooling config | RLS policies; PgBouncer; index design; migration safety on large tables |
| **Security hardening** | No rate limiting, MFA, password reset, audit log | OWASP Top 10 mapping; brute-force protection; secret management |
| **Frontend** | No `apps/web` | How a Next.js client would handle tokens (memory + refresh cookie), CORS with credentials, polling job status |
| **AI integration** | `packages/ai` is empty | Provider abstraction; validating LLM output with Zod; retries and cost control; evaluation; prompt injection from feedback text |
| **Testing depth** | No worker, contract, load or concurrency tests | Test pyramid; when to mock; testing races; testing at-least-once behaviour |

## Part C: talking about limitations (DRAFT: personalize)

> "It's a work in progress, and I keep an explicit list of gaps. The data path is designed to be safe under retries. Unique content hashes and `ON CONFLICT DO NOTHING` mean retries never duplicate rows. But I found that the bookkeeping isn't retry-safe: the duplicate counter can be wrong after a partial retry, and a failure between the database commit and the enqueue can leave a job stuck. I know how I'd fix both: count rows by job id at completion, and add a sweeper or a transactional outbox. Tenant isolation is application-level today, with RLS planned and documented in an ADR."

**Guidelines:**
- Name the limitation precisely, say how you found it (reading the code, a probe, tests), and give a concrete fix.
- Don't minimize the critical ones (A1–A3). Show you understand the impact.
- Separate "not built yet" (frontend, AI) from "built with a flaw" (the counter).

## Suggested order of work

This follows the [handover audit](../handover-audit.md#10-outstanding-tasks-prioritized):

1. A4 (push to a remote).
2. A1, A2, A3, plus A5 (tests that prove the fixes).
3. A6, A7, A8, A10.
4. Then Phase 3: the AI provider abstraction, Zod result schemas, fake provider and pipeline tests.
