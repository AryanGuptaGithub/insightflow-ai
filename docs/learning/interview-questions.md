# Interview Questions: InsightFlow AI

> Part of the [InsightFlow AI Engineering Handbook](README.md). Answers are grounded in commit `3e005e9`.
>
> **How to use:** cover the answer, say yours out loud, then compare. ★ = basic, ★★ = intermediate, ★★★ = senior-level. The answers are **model answers to learn from**, not scripts. Rephrase them in your own words.

## Architecture

**★ Q1. Describe the architecture in one sentence.**
A pnpm TypeScript monorepo with an Express API and a BullMQ worker, which share a Prisma/PostgreSQL package and coordinate through Redis (queue) and MinIO (file storage).

**★ Q2. Why separate the API and the worker?**
CSV processing is slow and can fail temporarily. A separate process keeps API responses fast, allows retries, survives restarts, and can scale independently.

**★★ Q3. How do the API and worker communicate?**
Never directly. The API writes the job row to PostgreSQL, the file to MinIO and `{ ingestionJobId }` to Redis. The worker reads the id from the queue and loads everything else. That's the claim-check pattern.

**★★ Q4. Why a monorepo?**
Both apps share the database schema, client and types. One repo means one commit can change the schema and its users together, and one type-check covers everything. The cost: workspace-aware tooling, and builds get harder. There's no production build yet.

**★★ Q5. What's the source of truth for job status?**
PostgreSQL. BullMQ's state is delivery bookkeeping; the API reads status from the `ingestion_jobs` table.

**★★★ Q6. What breaks first at 100× load?**
Likely the upload path (5 MB buffers in API memory, a synchronous parse), worker throughput (concurrency 2, whole-file parsing) and database writes. Fixes: presigned direct-to-S3 uploads, a streaming parser, `COPY` into a staging table, more workers, per-tenant fairness, and connection-pool sizing.

## Backend and API design

**★ Q7. What happens when a request comes in?**
helmet → cors → JSON → pino-http → cookieParser → router (authenticate → requireMembership → requireRole → validate/multer) → controller → service → repository → Prisma. Errors go to the central handler. See [request-lifecycle.md](../architecture/request-lifecycle.md).

**★ Q8. Why controller/service/repository layers?**
Each layer has one reason to change. Controllers handle HTTP, services handle business rules (no Express), repositories handle queries. Rules like "last owner can't leave" stay readable and testable.

**★ Q9. Why 202 for upload?**
The job is accepted but not processed yet. The client polls `GET .../ingestion/:jobId`.

**★★ Q10. How do you validate input?**
Zod schemas in `packages/shared` via a `validateBody` middleware (422 on failure). multer limits for files. Mapping JSON validated in the service. UUID checks on path ids. Lenient clamping for pagination.

**★★ Q11. How does pagination work, and what's its weakness?**
Offset pagination: `skip/take`, `limit` capped at 50, `meta.total`. It gets slow at deep pages and can skip or repeat items while rows are inserted. Cursor pagination on `(created_at, id)` fixes both.

**★★ Q12. Why does the API never use 400?**
Validation failures are well-formed requests with invalid content, so they get 422. It's a convention; what matters is consistency.

**★★★ Q13. Is `POST /jobs/:id/retry` RESTful?**
It's an RPC-style action. Acceptable and clearer than forcing it into CRUD. The alternative is modelling attempts as a sub-resource.

## Database

**★ Q14. Describe the schema.**
Users, organizations, organization_members (role), workspaces, refresh_tokens, data_sources, ingestion_jobs, feedback. 8 tables, 5 migrations. See [database-design.md](../architecture/database-design.md).

**★★ Q15. Why does `feedback` have `workspace_id` when it already has `ingestion_job_id`?**
Fast workspace-scoped queries without joins, and the de-duplication constraint `UNIQUE(workspace_id, content_hash)` needs it.

**★★ Q16. Where do you use transactions?**
Creating the data source and the ingestion job together (interactive transaction). List + count (batch transaction). Organization + owner membership (nested write).

**★★ Q17. Why UUIDs as primary keys?**
Not guessable or enumerable across tenants, generated in the app, safe in URLs. The cost is bigger indexes than integers.

**★★★ Q18. Find a race condition in your code.**
Register: check that the email is free, then insert. Two simultaneous requests → the unique index rejects one → Prisma P2002 → currently 500. Fix: rely on the constraint and map P2002 to 409. A worse one: two owners demoting each other concurrently can leave zero owners, because `countOwners` isn't locked. Fix: `SELECT … FOR UPDATE` in a transaction, or SERIALIZABLE isolation.

**★★★ Q19. What isolation level does Postgres use by default, and does your list+count rely on more?**
READ COMMITTED. Each statement sees its own snapshot, so the total can be off by one during inserts. Fine for pagination metadata.

## Authentication

**★ Q20. How are passwords stored?**
Argon2id hashes, salted automatically. Memory-hard, which resists GPU cracking.

**★ Q21. Access token vs refresh token?**
Access: a 15-minute JWT, checked by signature only, sent on every request. Refresh: a 30-day random opaque token, stored hashed in the database, sent only to `/auth` routes in an HttpOnly cookie, revocable.

**★★ Q22. Explain refresh-token rotation and reuse detection.**
Each refresh revokes the presented token and issues a new one in the same family. If a revoked token comes back, two parties had it, so the whole family is revoked. There's an integration test for this.

**★★ Q23. Why hash refresh tokens with SHA-256 instead of Argon2?**
They're 256-bit random values, so brute force is impossible at any speed. Hashing only protects against database leaks, and a fast hash keeps lookups cheap.

**★★ Q24. How do you protect the refresh cookie from XSS and CSRF?**
`HttpOnly` (no JavaScript access), `SameSite=Strict` (not sent cross-site), `Path=/api/v1/auth` (sent only where needed), `Secure` in production.

**★★★ Q25. Can a user be logged out instantly?**
Refresh tokens yes; access tokens no, they live up to 15 minutes. Options: shorter TTLs, a `jti` denylist in Redis, or a token-version check per request.

**★★★ Q26. Is there any account-enumeration risk?**
Login returns the same message for both failure cases. But register returns 409 `EMAIL_TAKEN`, and login timing differs: no Argon2 work happens for unknown emails (observed ~2 ms vs ~68 ms in one test run). Fix the timing with a dummy hash verification. Rate limiting is also missing.

## Multi-tenancy and authorization

**★ Q27. What's a tenant in your system?**
An organization. Workspaces are sub-containers inside it.

**★★ Q28. How do you stop cross-tenant access?**
Membership middleware derives the tenant context from the URL id plus the user's membership (404 otherwise). Services use only that context. Child ids are queried together with their parent id. Cross-tenant tests cover it.

**★★ Q29. Why 404 instead of 403?**
So outsiders can't tell whether an organization id exists. 403 is used only for members with an insufficient role.

**★★★ Q30. Why not Row-Level Security now?**
A documented decision ([ADR 0001](../adr/0001-defer-rls.md)): faster progress on ingestion and AI first, application-level isolation covered by tests, RLS in Phase 6. RLS needs a per-request session variable and a non-superuser role.

**★★★ Q31. What's the weakest point of your tenant isolation?**
It depends on every future query including the filter. One analytics query that forgets it leaks data. RLS, or repositories that require a tenant id, would close that gap.

## Queues and workers

**★ Q32. Why BullMQ?**
Retries, backoff, delayed jobs and stalled-job recovery out of the box on Redis, with a good TypeScript API.

**★★ Q33. What delivery guarantee do you get, and how do you cope?**
At-least-once. The processor is idempotent: it returns early for COMPLETED jobs, and inserts use `ON CONFLICT DO NOTHING` on a unique content hash.

**★★ Q34. How do retries work exactly?**
3 attempts; exponential backoff of 5 s, then 10 s. BullMQ emits `failed` after **every** failed attempt, so the handler checks `attemptsMade >= attempts` before marking the job FAILED in Postgres.

**★★ Q35. Why use the database id as the BullMQ jobId, and why does retry use a different one?**
A deterministic id de-duplicates accidental double-enqueues. On retry, the old BullMQ job still exists in the failed set, and adding the same id would be ignored, so a suffixed id is used.

**★★★ Q36. What happens if Redis is down right after the job row is committed?**
The enqueue fails, the client gets 500, and the job stays PENDING forever. Retry only accepts FAILED, so it can't be recovered. Fix: a transactional outbox, a sweeper that re-enqueues stale PENDING jobs, or a Postgres-backed queue.

**★★★ Q37. Can your worker crash because of a deleted workspace?**
By reading the code, yes: the job row cascades away, the attempts fail, and on the final failure the async `failed` handler's `update` throws with no catch. That's an unhandled rejection, which terminates Node by default. Fix: try/catch, `updateMany`, and `UnrecoverableError` for permanent failures.

## Data processing

**★ Q38. What does normalization do?**
Collapses whitespace; ratings become integers 1–5 or null; dates are parsed or null; empty content means a failed row.

**★★ Q39. How do you de-duplicate?**
SHA-256 of the lower-cased content, prefixed with the external id when mapped. `UNIQUE(workspace_id, content_hash)` + `createMany({ skipDuplicates: true })`.

**★★★ Q40. What's wrong with your duplicate counter?**
It equals `valid − insertedThisAttempt`. After a partial failure and retry, the job's own earlier rows count as duplicates. Fix: count `feedback WHERE ingestion_job_id = job.id` at completion.

**★★★ Q41. Is de-duplication by content alone a good idea?**
It's a trade-off. Without an external id, many customers writing "Great" collapse into one row and understate volume. Better keys would include customer or time, or de-duplication only within one file.

**★★ Q42. What edge cases exist in date parsing?**
`new Date()` reads `12/10/2026` as December 10th (US order). `31/12/2026` becomes null. Date-times without a zone use the server's time zone. Fix: an explicit format per mapping.

## Testing

**★ Q43. How is the project tested?**
Vitest + Supertest. HTTP-level tests against a real migrated test database; unit tests for JWT, passwords, UUIDs and normalization. 72 tests pass.

**★★ Q44. Why test against a real database instead of mocking Prisma?**
Constraints, cascades and query filters are exactly what tenant isolation depends on. Mocks would hide those bugs.

**★★ Q45. What's mocked, and why?**
S3 and the BullMQ queue in ingestion tests (`vi.mock`), so tests don't need MinIO or a running worker.

**★★ Q46. Why `fileParallelism: false`?**
All test files share one database and wipe it in `beforeEach`. Running them in parallel would let files delete each other's data.

**★★★ Q47. What's untested that worries you most?**
The worker: the processor's counters, retry behaviour, the `failed` handler. Also storage/queue failure paths in the upload, and concurrency races.

## Operations and security

**★★ Q48. How is configuration handled?**
One root `.env`, git-ignored. The API validates it with Zod at startup and exits on errors without printing values. The worker doesn't validate yet.

**★★ Q49. What security measures exist?**
helmet, Argon2id, JWT algorithm pinning, hashed refresh tokens, cookie flags, tenant 404s, role checks, upload limits, generic 500s, secrets out of git.

**★★★ Q50. What's missing before production?**
A build/bundle step, Dockerfiles, CI, rate limiting, CORS configuration, readiness checks, Prisma error mapping, worker hardening, RLS, monitoring and alerting, backups.

## Difficult senior-level follow-ups

These are the questions that separate "I built it" from "I understand it". Short answer outlines; see [technical-deep-dives.md](technical-deep-dives.md) for depth.

1. **"Walk me through every failure point in the upload request, and what state each leaves."** S3 put fails (clean); transaction fails (orphan file); enqueue fails (stuck PENDING, unrecoverable through the API); worker partial failure (correct data, wrong counters); final failure while the row is deleted (handler crash risk).
2. **"Your system claims idempotency. Prove it, and find where it isn't idempotent."** Data: yes, via unique hash + DO NOTHING. Counters: no. Upload POST: no (no Idempotency-Key).
3. **"If I delete a workspace while a job runs, what happens, step by step?"** (🔍 reasoned from code, not reproduced) Cascade deletes rows; the running job's inserts fail the foreign key (or later lookups return nothing); retries; the final `failed` handler update throws; unhandled rejection; the worker can exit; MinIO files are orphaned.
4. **"How would you add RLS without rewriting every repository?"** A Prisma client extension or wrapper that opens a transaction and `set_config('app.organization_id', …, true)` per request; a non-superuser role; policies per table (`feedback` through its workspace); tests that try raw queries without context.
5. **"Design the AI analysis pipeline on top of this."** A separate `analysis` queue triggered on COMPLETED; a provider interface returning `unknown`; Zod validation of outputs; batching; retries only on retryable errors; evidence checks; results in a `feedback_analyses` table with provider, model and schema version; a fake provider for tests. See [handover-audit.md §11](../handover-audit.md#11-phase-3-plan-aiprovider-zod-schemas-fake-provider-pipeline-tests).
6. **"How would you support 1 GB files?"** Presigned uploads; streaming parse; staging table + `COPY`; set-based `INSERT … SELECT … ON CONFLICT`; per-batch progress; resumable processing.
7. **"Your access token can't be revoked. A user reports a stolen laptop. What do you do?"** Revoke all refresh families (no endpoint for this yet), wait out the 15-minute TTL, or bump a per-user token version that `authenticate` checks.
8. **"Why should I trust your tests?"** They hit a real database with real constraints and include adversarial cross-tenant cases. But be honest about the gaps: the worker isn't tested, and neither are concurrency races.
