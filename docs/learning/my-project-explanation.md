# Explaining InsightFlow AI

> Part of the [InsightFlow AI Engineering Handbook](README.md). Facts verified against commit `3e005e9` (2026-12-18).
>
> ✏️ **Everything in quotation blocks is a DRAFT for you to personalize.** It only states what the repository and its history support. Where you had your own reasons for a choice that the repo doesn't record, add them in your own words. Don't adopt reasons you didn't have.

## Facts you can quote with confidence

| Fact | Value | Where it comes from |
|---|---|---|
| Runnable apps | 2: Express API, BullMQ worker | `apps/` |
| Shared packages | database (Prisma), shared (Zod schemas/types), config (tsconfig), ai (empty) | `packages/` |
| REST endpoints | 23 | [organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts), [auth.routes.ts](../../apps/api/src/modules/auth/auth.routes.ts), [app.ts](../../apps/api/src/app.ts) |
| Database tables / migrations | 8 / 5 | [schema.prisma](../../packages/database/prisma/schema.prisma) |
| Automated tests | 72 passing (63 API, 9 worker) on 2026-12-18 | `pnpm test` |
| Access / refresh token lifetime | 15 minutes / 30 days (defaults) | [env.ts](../../apps/api/src/config/env.ts) |
| Upload limit | 5 MB, CSV only | [upload.ts](../../apps/api/src/middleware/upload.ts) |
| Job retries | 3 attempts, exponential backoff (5 s, 10 s) | [ingestion.queue.ts](../../apps/api/src/queues/ingestion.queue.ts) |
| Insert batching | 500 rows per `INSERT … ON CONFLICT DO NOTHING` | [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) |
| Worker concurrency | 2 jobs at a time | [worker.ts](../../apps/worker/src/worker.ts) |
| History | 51 commits, 2026-11-11 → 2026-12-18 | `git log` |

## What NOT to claim

Be precise. Interviewers often probe the edges of a claim.

- ❌ "It does AI sentiment analysis." It's **planned**; `packages/ai` is empty.
- ❌ "It has a dashboard." There's **no frontend** yet.
- ❌ "It uses pgvector for semantic search." Only the Docker image supports it; the extension isn't enabled.
- ❌ "It uses Row-Level Security." Deferred to Phase 6 ([ADR 0001](../adr/0001-defer-rls.md)).
- ❌ "It's deployed in production" or "it handles X users". There's no deployment, no load testing, and no users.
- ✅ Instead: "It's an in-progress backend: auth, multi-tenancy and a CSV ingestion pipeline are built and tested; AI analysis is the next phase."

## The 30-second introduction (DRAFT)

> "InsightFlow AI is a multi-tenant backend I'm building to turn raw customer feedback into insights. Today, companies can sign up, organize their teams into organizations and workspaces with role-based access, and upload CSV exports of feedback. A background worker normalizes and de-duplicates the data into Postgres. It's a TypeScript monorepo with Express, Prisma, BullMQ on Redis, and S3-compatible storage. The next phase adds AI analysis, with a provider-independent design."

## The 2-minute explanation (DRAFT)

> "InsightFlow AI is a B2B backend for customer-feedback analysis. The goal is to take messy exports from support tools or surveys and turn them into sentiment, recurring issues and recommendations. I've built the foundation and the ingestion pipeline; the AI analysis is the next phase.
>
> It's a pnpm monorepo in TypeScript with two runnable services: an Express 5 REST API and a BullMQ worker. They share a Prisma package for Postgres and a package of Zod schemas.
>
> **Auth** uses short-lived JWT access tokens and rotating refresh tokens in an HttpOnly cookie. Passwords are hashed with Argon2id. Only a SHA-256 hash of each refresh token is stored, and reuse of an old token revokes the whole token family.
>
> **Multi-tenancy:** an organization is the tenant. Every tenant route goes through a membership middleware that returns 404 for anything the caller doesn't belong to, plus role checks for writes. Nested resources like workspaces are always queried together with their organization id, which prevents IDOR.
>
> **Ingestion** is the most interesting part. The user previews a CSV, maps its columns, and uploads it. The API stores the file in S3 (MinIO locally), creates the job in a transaction, enqueues only the job id, and returns 202. The worker downloads the file, normalizes each row and inserts in batches with `ON CONFLICT DO NOTHING` on a content hash, so retries and re-uploads never duplicate data. BullMQ retries failures with backoff.
>
> There are 72 automated tests, mostly HTTP-level tests against a real test database, including cross-tenant access attempts. I'm also clear about the gaps: the worker isn't tested yet, the upload's storage, database and queue steps aren't atomic, and Row-Level Security is deliberately deferred. Those are next, along with the AI provider abstraction."

## The detailed technical walkthrough (5–7 minutes)

Use this structure on a whiteboard. Draw first, then talk through each box.

```text
             ┌──────────────────────── apps/api (Express 5) ─────────────────────────┐
 client ───► │ helmet → cors → json → pino-http → cookies                            │
             │   /auth/*                 (register, login, refresh, logout, me)       │
             │   /organizations/*  → authenticate → requireMembership → requireRole   │
             │                       → validate / multer → controller → service → repo│
             └───────┬───────────────────────┬────────────────────────┬──────────────┘
                     │ Prisma                │ S3 PutObject           │ Queue.add({id})
                     ▼                       ▼                        ▼
               PostgreSQL 17            MinIO (files)            Redis (BullMQ)
                     ▲                       ▲                        │
                     │ createMany            │ GetObject              │ job
                     └──────────── apps/worker (BullMQ Worker, concurrency 2) ◄──┘
```

Talk track, one point per box:

1. **Monorepo and tooling.** pnpm workspaces. Packages are consumed as TypeScript source and run with `tsx`; `tsc --noEmit` is the type gate. CommonJS with extensionless imports. One root `.env`, validated by Zod in the API at startup ([monorepo-architecture.md](../architecture/monorepo-architecture.md)).
2. **Request pipeline.** Global middleware, then per-route chains. Express 5 forwards async errors to a single error handler that produces a consistent `{ success, message, error: { code } }` envelope ([request-lifecycle.md](../architecture/request-lifecycle.md)).
3. **Authentication.** A 15-minute HS256 access token in the body; a 30-day opaque refresh token in an HttpOnly, SameSite-Strict cookie scoped to `/api/v1/auth`, stored hashed, rotated on every use, with family revocation on reuse ([02](../implementation/02-authentication.md)).
4. **Tenancy.** A shared schema with tenant-id columns. Membership middleware is the single source of tenant context. Roles OWNER/ADMIN/MEMBER/VIEWER, with a last-owner invariant. 404 across tenants. RLS planned per ADR 0001 ([03](../implementation/03-multi-tenancy.md)).
5. **Data model.** org → members, workspaces → data sources, jobs, feedback. `feedback` carries `workspace_id` directly for fast filtering, and for the `UNIQUE(workspace_id, content_hash)` de-duplication index ([database-design.md](../architecture/database-design.md)).
6. **Ingestion API.** Preview (parse 6 rows) → mapping → upload: validate against headers, PutObject, one transaction for the source and job, enqueue the id, 202. Clients poll the job ([05](../implementation/05-csv-ingestion.md)).
7. **Worker.** At-least-once delivery. Idempotent: skip COMPLETED jobs, and `ON CONFLICT DO NOTHING` on inserts. 3 attempts with exponential backoff; a `failed` listener marks the final failure; graceful shutdown on SIGTERM ([06](../implementation/06-background-jobs.md)).
8. **Normalization.** Whitespace collapsed, ratings 1–5 or null, lenient dates, SHA-256 of the lower-cased text (scoped by the external id when there is one) ([07](../implementation/07-data-normalization.md)).
9. **Testing.** Vitest + Supertest against a real test database; S3 and the queue mocked in ingestion tests; pure unit tests for normalization; cross-tenant tests throughout.
10. **What I'd do next.** Harden ingestion (an outbox or sweeper, a correct counter, a safe failure handler, worker tests), then the AI provider abstraction with Zod-validated outputs and a fake provider for tests.

## Handling "what would you do differently?" (DRAFT)

> "Three things. First, I'd make the upload's storage, database and queue steps recoverable from the start, with a transactional outbox or at least a sweeper, because a Redis failure right after the commit can leave a job stuck. Second, I'd write the worker tests alongside the processor; that would have caught the duplicate counter being wrong after a partial retry. Third, I'd validate the worker's configuration and job data with Zod the way the API does, instead of using non-null assertions and a type cast."

## Handling "what was the hardest part?" (DRAFT: only use it if it's true for you)

These are the parts of the codebase with the most technical depth. Pick the one you actually found hardest, and explain it with your own experience:

- Getting refresh-token rotation and reuse detection right, including the family concept ([deep dive](technical-deep-dives.md#1-refresh-token-rotation-and-reuse-detection)).
- Designing ingestion so retries are safe: idempotency plus the de-duplication key ([deep dive](technical-deep-dives.md#4-de-duplication-and-the-duplicate-counter)).
- Tenant isolation for nested resources ([deep dive](technical-deep-dives.md#2-tenant-isolation-end-to-end)).
