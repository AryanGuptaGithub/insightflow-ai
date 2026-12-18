# InsightFlow AI: Repository Audit and Handover

**Audited:** 2026-12-18, at commit `3e005e9` on `main`.
**Method:** I read every source file, ran the typecheck and both test suites, ran Prisma validation and migration status, and ran one throwaway probe against the test database. No repository files were changed during the audit.

> This report describes the code as of `3e005e9`. If later commits change any of this, trust the code.
>
> **Update (2026-12-18, after this audit):** `README.md` and `docs/progress.md` were corrected to match the findings in §9, and an engineering handbook was added at [docs/learning/README.md](learning/README.md). Sections 2 and 9 below describe the documentation as it stood *before* those corrections.

---

## 1. Project overview

**Purpose:** a multi-tenant SaaS that turns raw customer feedback (CSV uploads today) into sentiment, recurring-issue detection and evidence-backed recommendations. **Only the backend foundation and the CSV ingestion pipeline exist so far. There is no AI code and no frontend.**

**Architecture:** a pnpm monorepo (`apps/*`, `packages/*`) of TypeScript services, run straight from source with `tsx`.

```
Client ──HTTP──► apps/api (Express 5) ──► PostgreSQL (Prisma 7)
                     │  ├─► MinIO / S3   (stores uploaded CSV)
                     │  └─► Redis/BullMQ (enqueues "ingestion" job)
                     ▼
               apps/worker (BullMQ consumer) ──► S3 (reads CSV) ──► PostgreSQL (feedback rows, job status)
```

| Package | Role | Used by |
|---|---|---|
| `@insightflow/api` | REST API: auth, organizations, workspaces, ingestion | — |
| `@insightflow/worker` | BullMQ worker: CSV parse, normalize, dedupe, insert | — |
| `@insightflow/database` | Prisma schema, migrations, singleton client (pg adapter) | api, worker |
| `@insightflow/shared` | Zod request schemas, `ApiSuccess`/`ApiError` types | api only (worker duplicates a type) |
| `@insightflow/config` | `tsconfig.base.json` only | all |
| `@insightflow/ai` | **Empty stub** (`export {};`) | nobody |

**Stack (installed versions):**

| Layer | Tools |
|---|---|
| Runtime and tooling | Node 24.14.1, pnpm 11.1.3, **TypeScript 7.0.2** (native compiler), tsx 4.23 |
| API | Express 5.3, Zod 4.6, Prisma **7.10.1, pinned exactly**, with `@prisma/adapter-pg` and the new `prisma-client` generator writing to `src/generated/prisma` |
| Jobs and storage | BullMQ 6.7, `@aws-sdk/client-s3` 3.x, csv-parse 7, multer 2.5 (in-memory, 5 MB) |
| Auth | jose 5 (JWT, HS256), argon2 0.45 (argon2id) |
| Logging and security | pino 10 and pino-http 11, helmet 8, cors, cookie-parser |
| Tests | Vitest 5.1, Supertest 7.3 |
| Docker services | `pgvector/pgvector:pg17` on host port 5433, `redis:7-alpine` on 6378, `minio/minio:latest` on 9000/9001 |

**Code conventions to keep following:**
- Each module has `*.routes` → `*.controller` (thin) → `*.service` (throws `AppError`) → `*.repository` (Prisma only).
- Every response uses the envelope `{success, message, data, meta?}` or `{success:false, message, error:{code}}`.
- Cross-tenant access returns **404, never 403**.
- Request Zod schemas live in `packages/shared`.
- Tests are Supertest calls against a real test database.
- Commits use conventional-commit style.
- Packages are CommonJS: no `"type":"module"`, `main: src/index.ts`, extensionless relative imports.

`progress.md` refers to a **"spec section 9"**, but the spec is not in the repo. Whoever continues the work needs a copy of the original spec.

## 2. Repository structure

```
insightflow-ai/
├── .env                      # ignored by git (18 vars, all set)
├── .env.example              # tracked; placeholder values
├── .gitignore / .gitattributes (LF enforced)
├── docker-compose.yml        # postgres(pgvector) + redis + minio
├── package.json              # root scripts: dev:api, typecheck, test
├── pnpm-workspace.yaml       # workspaces + allowBuilds (argon2, prisma, esbuild…)
├── README.md
├── docs/
│   ├── progress.md           # progress tracker (stale, see §9)
│   ├── handover-audit.md     # this file
│   └── adr/0001-defer-rls.md # RLS deferred to Phase 6
├── infrastructure/docker/, infrastructure/scripts/   # EMPTY (and untracked: git ignores empty dirs)
├── apps/
│   ├── api/
│   │   ├── vitest.config.mts # loads ../../.env, points DATABASE_URL at TEST_DATABASE_URL
│   │   └── src/
│   │       ├── app.ts / server.ts          # app wiring vs listen()
│   │       ├── config/env.ts, logger.ts    # Zod env validation, pino
│   │       ├── middleware/                 # authenticate, organization-access (requireMembership),
│   │       │                               # require-role, validate, upload (multer), error-handler
│   │       ├── modules/
│   │       │   ├── auth/            routes, controller, service, repository, test
│   │       │   ├── organizations/   routes (ALSO mounts workspace + ingestion routes), controller, service, repository, test
│   │       │   ├── workspaces/      controller, service, repository (no routes file)
│   │       │   └── ingestion/       controller, service, repository, test (no routes file)
│   │       ├── queues/ingestion.queue.ts   # BullMQ Queue producer
│   │       ├── storage/storage.ts          # S3 put/getText
│   │       ├── types/express.d.ts          # req.userId / organizationId / memberRole
│   │       └── utils/                      # errors, jwt, password, refresh-token, uuid (+ tests)
│   └── worker/src/
│       ├── worker.ts                       # BullMQ Worker, failed handler, shutdown
│       ├── processors/csv.processor.ts     # the ingestion pipeline
│       └── services/normalize.ts (+ test)  # row normalization + content hash
└── packages/
    ├── ai/src/index.ts       # `export {};` and nothing else
    ├── config/tsconfig.base.json  # ES2022, Node16 module, strict
    ├── database/
    │   ├── prisma.config.ts  # loads ../../.env
    │   ├── prisma/schema.prisma, prisma/migrations/ (5)
    │   └── src/index.ts      # PrismaClient singleton; src/generated/ is ignored by git
    └── shared/src/           # auth.ts, organisation.ts, ingestion.ts, index.ts (ApiResponse types)
```

## 3. Development progress (verified against the code)

| Phase | Docs say | Actual state |
|---|---|---|
| **1: Foundation** | Done | **Functionally done.** Its completion criteria are met and tested: register, login, orgs, workspaces, tenant isolation. Two items are ticked but **not implemented**: the pgvector extension and RLS. No Next.js app (deferred). Organizations have only create/read; "Organization CRUD" is ticked but there's no update or delete endpoint. |
| **2: CSV ingestion** | `[x]` (no breakdown) | **Happy path done.** Preview, upload with column mapping, S3 storage, queue, worker normalization and dedup, job list/get/retry, duplicate counts. **Hardening gaps (§10):** worker crash risk, wrong duplicate counts on retry, jobs that can stay PENDING forever, no failure reason stored, no worker tests. |
| **3: Multi-provider AI** | `[]` | **Not started.** `packages/ai` is an empty stub. No SDKs, no interfaces, no schemas, no AI tables, no AI env vars. |
| 4–6 | Not started | Not started. pgvector exists only as the Docker image. |

**Fully implemented:**
- Argon2id hashing.
- JWT access tokens (15 min).
- Refresh-token rotation with family revocation on reuse; HttpOnly cookie.
- `/auth/me`.
- Organizations: create and list; creator becomes OWNER; unique slugs.
- Membership roles OWNER/ADMIN/MEMBER/VIEWER, with last-owner protection.
- Workspace CRUD.
- CSV preview and upload.
- The worker pipeline.
- Job list (paginated), get and retry.
- Zod env validation.
- Centralized errors.

**Partially implemented:**
- Org CRUD: no update or delete.
- Duplicate tracking: miscounts after retries.
- Logging: request logger is not wired to the configured logger.
- Worker robustness.
- Setup docs.

**Missing:**
- A read API for ingested feedback (there's no way to fetch the `feedback` rows).
- Data-source endpoints.
- RLS.
- The pgvector extension and vector columns.
- Rate limiting.
- Build and start scripts, Dockerfiles, CI.
- A linter.
- The frontend.
- All AI work.

## 4. Backend inspection

**Endpoints (23).** All are under `/api/v1`. Everything under `/organizations` requires a Bearer token and goes through `authenticate`. Routes with `:id` also run `requireMembership`, which returns 404 for non-members or malformed ids.

| Method | Path | Role required | Notes |
|---|---|---|---|
| GET | `/health` | public | |
| POST | `/auth/register`, `/auth/login` | public | Zod-validated; sets the `refresh_token` cookie (path `/api/v1/auth`, SameSite=Strict) |
| POST | `/auth/refresh`, `/auth/logout` | cookie | rotation; reuse revokes the family |
| GET | `/auth/me` | bearer | |
| POST / GET | `/organizations` | bearer | create / list mine |
| GET | `/organizations/:id` | member | |
| GET | `/organizations/:id/members` | member | |
| POST | `/organizations/:id/members` | OWNER, ADMIN | add by email; role ∈ ADMIN/MEMBER/VIEWER |
| PATCH | `/organizations/:id/members/:userId` | OWNER, ADMIN | owner-change rules live in the service |
| DELETE | `/organizations/:id/members/:userId` | member | self-removal, or OWNER/ADMIN |
| GET / POST | `/organizations/:id/workspaces` | member / OWNER, ADMIN | |
| GET / PATCH / DELETE | `/organizations/:id/workspaces/:workspaceId` | member / OWNER, ADMIN / OWNER | |
| POST | `…/workspaces/:workspaceId/ingestion/preview` | OWNER, ADMIN, MEMBER | multipart `file`; returns headers + 5 sample rows |
| POST | `…/ingestion/upload` | OWNER, ADMIN, MEMBER | multipart `file` + `mapping` (JSON string); returns 202 |
| GET | `…/ingestion?page&limit` | member | limit ≤ 50, newest first |
| GET | `…/ingestion/:jobId` | member | hides `fileKey` |
| POST | `…/ingestion/:jobId/retry` | OWNER, ADMIN, MEMBER | only FAILED jobs; returns 202 |

**Database:** 8 models / tables:
- `users`, `organizations`, `organization_members` (unique per user+org), `workspaces`
- `refresh_tokens` (sha256 hash, `family_id`)
- `data_sources`, `ingestion_jobs` (status enum, `mapping` JSONB, total/processed/failed/duplicate counts)
- `feedback`: **unique on (`workspace_id`, `content_hash`)**

All 5 migrations are applied to the dev DB and `prisma validate` passes. There are no pgvector, RLS or AI tables. `DataSource.sourceType` and `status` are free-text strings rather than enums.

**Auth and authorization:** solid, and covered by 15 tests.
- Gaps:
  - No rate limiting on login.
  - A unique-constraint race (two concurrent registers or adds) returns 500 instead of 409, because the error handler has no Prisma P2002 mapping.
- **Verified bug:** PATCH or DELETE on `/members/not-a-uuid` returns **500 INTERNAL_ERROR**. Every other route guards ids with `isUuid`; these two don't ([apps/api/src/modules/organizations/organizations.routes.ts:32-34](../apps/api/src/modules/organizations/organizations.routes.ts#L32-L34)).

**Ingestion pipeline and duplicate tracking:**
1. `upload` validates the mapping (`content` required; `externalId`, `customerId`, `rating`, `submittedAt`, `product` optional) and checks the mapped columns exist in the file.
2. It stores the file at `workspaces/{wsId}/{uuid}.csv`.
3. In one transaction it creates the `DataSource` and the `IngestionJob` (PENDING).
4. It enqueues `process-csv` (3 attempts, exponential backoff, BullMQ jobId = the job's id).
5. The worker (concurrency 2) skips COMPLETED jobs and sets PROCESSING. It downloads and parses the whole CSV, then normalizes each row: collapses whitespace, keeps ratings only if they're integers 1–5, otherwise null, parses dates or nulls them.
6. The hash is `sha256(externalId + "\n" + lowercase(content))`, or content alone when there's no externalId.
7. Rows with empty content count as `failedRows`.
8. Inserts go in batches of 500 via `createMany({ skipDuplicates: true })`.
9. `duplicateRows = valid − inserted`. Dedup applies **across the whole workspace and across jobs**.

**Duplicate-tracking flaw:** if an attempt inserts some batches and then fails, the BullMQ retry (or a manual retry) re-inserts those rows. They conflict with rows *this same job* already wrote, so they're reported as **duplicates, not processed** ([apps/worker/src/processors/csv.processor.ts:45](../apps/worker/src/processors/csv.processor.ts#L45), [apps/worker/src/processors/csv.processor.ts:71](../apps/worker/src/processors/csv.processor.ts#L71)). The commit that added duplicate tracking (`3e005e9`) added no tests.

**Error handling and validation:**
- `AppError` and `MulterError` map to the envelope; anything else returns a 500.
- `validateBody` covers bodies only. Query and params are validated ad hoc.
- The env is validated in the API, **but not in the worker**, which uses `process.env[...]!`.

## 5. Frontend inspection

**No frontend exists.** There is no `apps/web` and no Next.js dependency anywhere; progress.md defers it to Phase 5.

What a future frontend can reuse: the Zod schemas and `ApiResponse` types in `packages/shared`, and the cookie-plus-bearer auth flow.

Backend changes the frontend will need first:
- CORS is currently `cors()`, which allows every origin and no credentials. Set a specific origin and `credentials: true`.
- Add a feedback list endpoint (there's nothing to display yet).
- Add progress updates on ingestion jobs. Today the counts are written only on completion.

## 6. AI architecture

| Question | Answer |
|---|---|
| AI packages | `packages/ai`: package.json description says "Multi-provider AI abstraction"; `src/index.ts` = `export {};`; dependencies are only `typescript` and `@types/node`; **no zod, no vitest, no test script** |
| Current AI integration | **None.** No OpenAI, Anthropic, Gemini or Ollama SDK anywhere; no AI env vars; no analysis queue |
| `AIProvider` interface | **Does not exist** |
| Zod schemas for AI results | **Do not exist** |
| Fake / mock provider | **Does not exist** |
| pgvector | Docker image only; `CREATE EXTENSION vector` was never migrated |

**Needed for multi-provider support:**
- A provider interface, with output validation owned by the pipeline rather than by each provider.
- Zod result schemas. Zod 4's `z.toJSONSchema()` can feed each provider's structured-output mode.
- A deterministic fake provider.
- Provider config and selection: `AI_PROVIDER`, `AI_MODEL`, API keys, validated in the apps rather than inside the package.
- Typed retryable and non-retryable errors.
- Tables for results (e.g. `feedback_analyses`).
- An `analysis` queue that starts when ingestion completes.
- Real provider adapters.
- Usage and cost tracking.

## 7. Testing and code quality

| Check | Result (2026-12-18) |
|---|---|
| `pnpm -r typecheck` | ✅ passes in all 6 packages that have the script (`config` has none) |
| API tests (Vitest + Supertest) | ✅ **63 / 63 pass** in 7 files: auth 15, organizations/workspaces 19, ingestion 18, health/404 2, jwt 3, password 4, uuid 2 |
| Worker tests | ✅ **9 / 9 pass** (`normalize.test.ts`) |
| Coverage | Not measurable: no `@vitest/coverage-*` installed |
| Lint | **No ESLint, Prettier or Biome config.** A stricter `tsc --noUnusedLocals` pass finds 3 issues: unused `logger` and `timeStamp` in [apps/api/src/app.ts:6-8](../apps/api/src/app.ts#L6-L8), and an unused `actorRole` in [apps/api/src/modules/organizations/organizations.service.ts:48](../apps/api/src/modules/organizations/organizations.service.ts#L48) |
| Build | **No build path.** No `build` or `start` scripts; `main: dist/server.js` is never produced, and the workspace packages export raw `.ts`, so the services run only under tsx. No Dockerfiles, no CI. |

**What runs untested:**
- `csv.processor.ts`: status transitions, counts, duplicate tracking.
- The worker's failed handler.
- `storage.ts`, and the real queue (both are mocked in ingestion tests).

**Test quality notes:**
- [apps/api/src/modules/auth/auth.test.ts:150-158](../apps/api/src/modules/auth/auth.test.ts#L150-L158) has two tests named "reject a bad token"; one sets a misspelled `Authorzation` header.
- Running the suite needs Postgres on 5433 with a separate, already-migrated test DB, plus Redis on 6378. The queue module connects at import time.

## 8. Git status (at audit time)

- **Branch:** `main`, the only branch. No tags, no stash.
- **HEAD:** `3e005e9 feat: track duplicate rows in ingestion jobs` (2026-12-18). 51 commits since 2026-11-11.
- **Working tree:** clean. Ignored files: `.env` and `packages/database/src/generated/`.
- **⚠️ No git remote is configured.** All history exists only on the development machine.

**Recent history:**
```
3e005e9 feat: track duplicate rows in ingestion jobs
d739903 feat(api): add ingestion job list, get and retry endpoints   (tests)
c5994a6 feat(api): add ingestion job list, get and retry endpoints   (code; same message reused)
be396ca feat(worker): add csv processor and bullmq worker
539d56c feat(worker): add csv row normalization with tests
5b958f2 feat(api): add csv upload endpoint with mapping and queue
63139e2 feat(database): add mapping column to ingestion jobs
600e1ee feat(shared): add csv column mapping schema and bullmq deps
4b5047a docs: update progress notes and add ADR for deferring RLS
578303c feat(api): add csv preview endpoint
11a8171 feat(api): add s3 storage wrapper
0ddb1b1 feat(database): add ingestion tables migration
```

**Secrets:**
- `.env` is ignored (`.gitignore` line 12) and has never appeared in history.
- The tracked `.env.example` holds placeholders. The one exception: `S3_ACCESS_KEY` matches the local value, but that's the local MinIO access-key ID, not the secret key. Low risk.
- **Env var names** (all set in `.env`): `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `REDIS_PORT`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `NODE_ENV`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `TEST_DATABASE_URL`, `JWT_ACCESS_SECRET`.
- Optional, with defaults: `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TTL_DAYS`.
- The test DB is a different database from the dev DB on the same server, so running tests can't wipe dev data.

## 9. Documentation vs. reality

| Doc claim | Reality |
|---|---|
| progress.md header: "Phase 1, Task 5, last commit 04799f5" | HEAD is `3e005e9`; Phase 2 is done |
| `[x]` Enable pgvector extension | No such migration |
| `[x]` Row-Level Security | Not implemented, and ADR 0001 defers it to Phase 6 (the doc contradicts itself) |
| "Organization CRUD" `[x]` | Create and read only |
| "Phases 2 to 6 (not started)" heading | Phase 2 is ticked; Phase 3 uses a malformed `[]` |
| Migrations list: only `init` | 5 migrations exist |
| API endpoints: only `/health` | 23 endpoints |
| Dependency list and local services | Missing argon2, jose, multer, bullmq, csv-parse, aws-sdk, cookie-parser; MinIO not mentioned |
| README: `pnpm db:generate` / `pnpm db:migrate` | No such root scripts. Use `pnpm --filter @insightflow/database db:generate` and `db:migrate` |
| README: run `docker compose up` *before* copying `.env` | Compose needs `.env` first |
| README: `apps/` has a web frontend; `docs/` has architecture, database and API docs; Next.js in the stack | None of these exist |
| README setup | Doesn't mention creating the MinIO bucket (no script does it) or creating and migrating the test DB |

## 10. Outstanding tasks (prioritized)

**Critical**
1. **Worker can crash.** The async `failed` handler has no try/catch ([apps/worker/src/worker.ts:15-23](../apps/worker/src/worker.ts#L15-L23)). If a workspace is deleted while its job is retrying, `ingestionJob.update` throws P2025, the promise rejection goes unhandled, and the worker process exits. Found by reading the code; not reproduced.
2. **Duplicate counts are wrong after retries** (see §4). Fix by counting `feedback` rows `WHERE ingestion_job_id = job.id` at completion, then add processor tests.
3. **Jobs can stay PENDING forever.** If `ingestionQueue.add` fails after the DB commit, the job is never processed, and retry only accepts FAILED. If the transaction fails after `storage.put`, the S3 object is orphaned ([apps/api/src/modules/ingestion/ingestion.service.ts:74-91](../apps/api/src/modules/ingestion/ingestion.service.ts#L74-L91)).
4. **No git remote.** Push to a private remote.
5. **Fresh-clone setup is broken.** The README scripts don't exist, nothing creates the bucket, and test-DB migration isn't documented.

**Incomplete (Phase 2 hardening)**
- No `failureReason` column on `IngestionJob`.
- No progress updates while processing.
- Worker env isn't validated and it logs with `console`.
- `job.mapping as ColumnMapping` assumes the mapping is non-null.
- Retry doesn't reset the counts.
- Malformed `:userId` returns 500 (verified).
- Prisma P2002 isn't mapped to 409.
- No feedback read endpoint.

**Technical debt**
- Redis connection parsing drops the password, db index and TLS (both apps).
- pino-http isn't given the app's `logger`: request logs show up in tests and the redaction config doesn't apply. There's also a redaction typo, `req.headers.cokkie` ([apps/api/src/config/logger.ts:6](../apps/api/src/config/logger.ts#L6)).
- Leftover `console.error` in the error handler.
- Open CORS; no rate limiting.
- Duplicated code:
  - The UUID regex appears 3 times.
  - The S3 client exists in both API and worker.
  - `ColumnMapping` is redefined in the worker instead of imported from shared.
- `ioredis` is an unused API dependency.
- Inconsistent text: the `"LAST OWNER"` error code has a space; typos like "retrived"; GET workspace replies "Workspace updated".
- Odd names: the `ingestionsJobs` relation; the `add_job_mappingpnpm` migration folder.
- CSV parsing differs: preview is strict, the worker uses `relax_column_count`.
- No build, Dockerfiles, CI, linter or coverage tooling; `infrastructure/` is empty.

**Recommended order**
1. Fix critical items 1–3 and add `csv.processor` tests.
2. Push to a remote.
3. Fix the README and progress.md.
4. Phase 3 steps below.
5. Then the AI tables, analysis queue and real providers.

## 11. Phase 3 plan: AIProvider, Zod schemas, fake provider, pipeline tests

Keep `packages/ai` **pure**: no Prisma, Express, BullMQ or env reading. The worker does the integration later.

**Step 0: package setup.** Add `zod@^4.6.7` (matching shared), dev dependency `vitest@^5.1.0`, and `"test": "vitest run"` so `pnpm -r test` picks it up. Keep the CommonJS / extensionless-import convention.

```
packages/ai/src/
  schemas.ts   provider.ts   prompts.ts   pipeline.ts   registry.ts
  providers/fake.ts   testing/provider-contract.ts   index.ts   *.test.ts
```

**Step 1: Zod result schemas** (`schemas.ts`), plus an exported `ANALYSIS_SCHEMA_VERSION`:
```ts
export const sentimentSchema = z.enum(["positive", "neutral", "negative", "mixed"]);
export const issueSchema = z.object({
  label: z.string().trim().min(1).max(80),
  severity: z.enum(["low", "medium", "high"]),
  evidence: z.string().trim().min(1).max(500), // verbatim quote from the feedback
});
export const feedbackAnalysisSchema = z.object({
  feedbackId: z.string().min(1),
  sentiment: sentimentSchema,
  sentimentScore: z.number().min(-1).max(1),
  confidence: z.number().min(0).max(1),
  topics: z.array(z.string().trim().min(1).max(60)).max(5),
  issues: z.array(issueSchema).max(5),
  summary: z.string().trim().max(280),
});
export const analysisBatchResultSchema = z.object({ results: z.array(feedbackAnalysisSchema) });
export type FeedbackAnalysis = z.infer<typeof feedbackAnalysisSchema>;
```

**Step 2: AIProvider interface** (`provider.ts`). Providers only move data and return `unknown`; the pipeline owns validation, so every provider gets identical checks.
```ts
export interface AnalysisItem { id: string; content: string; rating?: number | null; product?: string | null }
export interface AnalysisRequest { items: readonly AnalysisItem[]; schemaVersion: string }
export interface ProviderResponse { output: unknown; model: string; usage?: { inputTokens: number; outputTokens: number } }
export interface AIProvider {
  readonly name: string;
  analyze(req: AnalysisRequest, opts?: { signal?: AbortSignal }): Promise<ProviderResponse>;
}
export class AIProviderError extends Error {
  constructor(msg: string, readonly retryable: boolean, options?: { cause?: unknown }) { super(msg, options); }
}
```
`prompts.ts` holds the shared prompt builder and `z.toJSONSchema(analysisBatchResultSchema)` for real providers later.

**Step 3: fake provider** (`providers/fake.ts`):
- Deterministic and offline. Sentiment comes from keywords, with the rating overriding (1–2 negative, 4–5 positive). Topics come from a small keyword map, and evidence is an actual substring of the content.
- A `script` option steers successive calls: `"ok" | "invalid-output" | "drop-one" | "unknown-id" | "retryable-error" | "fatal-error"`, plus an optional `respond(req)` override.
- It records `calls` so tests can assert batching.
- `registry.ts`: `createProvider({ provider: "fake" })`. Real providers come later.

**Step 4: pipeline** (`pipeline.ts`): `analyzeFeedback(provider, items, { batchSize = 20, maxAttempts = 2 })` returns `{ analyses, failures: {id, reason}[], usage }`, where `reason` is one of `INVALID_OUTPUT`, `MISSING_RESULT`, `PROVIDER_ERROR`. It:
- chunks the items into batches,
- retries only errors marked retryable, and retries once on schema failure,
- reconciles ids: drops unknown ids, de-duplicates, marks missing ones as failures,
- drops issues whose evidence doesn't appear in the content.

**Step 5: provider-independent tests:**
- `schemas.test.ts`: valid output passes; out-of-range score, an unknown sentiment and more than 5 topics are rejected; `toJSONSchema` succeeds.
- `fake-provider.test.ts`: output is deterministic and passes the schema.
- `pipeline.test.ts`:
  - 45 items at batch size 20 → 3 calls and 45 results.
  - Invalid output once → retried and succeeds; always invalid → the batch lands in `failures`.
  - `drop-one` → one `MISSING_RESULT`; `unknown-id` → ignored.
  - Retryable error → retried; fatal error → no retry.
  - Fabricated evidence → the issue is removed.
  - Empty input → zero calls.
- `testing/provider-contract.ts`: a `describeProviderContract(makeProvider)` suite that real providers later run against recorded fixtures, never live keys in CI.

**Done when:** `pnpm -r typecheck` and `pnpm -r test` pass with no network access, and `packages/ai` depends only on zod. Suggested commits, one per step, e.g. `feat(ai): add analysis result schemas`.

**Follow-on, outside these four steps:**
- A `feedback_analyses` table (unique `feedback_id`, provider, model, schema_version, results).
- An `analysis` BullMQ queue enqueued when ingestion completes.
- Real adapters.
- `AI_*` env validation in the apps.
- Usage tracking.

**Open decisions:** which providers come first, whether the sentiment labels above are right, and whether storing per-feedback analysis belongs in Phase 3 or Phase 4.
