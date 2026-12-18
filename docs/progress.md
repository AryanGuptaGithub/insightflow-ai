# InsightFlow AI: Development Progress

**Last verified:** 2026-12-18 against commit `3e005e9` (see [handover-audit.md](handover-audit.md))
**Current phase:** 2: CSV Ingestion. Implemented; hardening gaps open (see below).
**Next planned:** Phase 3: Multi-Provider AI Integration (not started). Recommended first: the Phase 2 hardening items marked critical.
**Last commit:** 3e005e9

Legend: [x] done, [ ] pending, ⚠️ note or correction

Engineering handbook: [docs/learning/README.md](learning/README.md)

---

## Phase 1: Project Foundation

### Task 1: Monorepo setup
- [x] 1.1 Verify Node, pnpm, Git
- [x] 1.1 Create repo root, `git init`, `pnpm init`
- [x] 1.2 Create `pnpm-workspace.yaml`
- [x] 1.2 Rewrite root `package.json`
- [x] 1.2 Create `.gitignore`
- [x] 1.2 Create `.gitattributes` (fixed missing space; LF enforced)
- [x] 1.2 Run `pnpm install` and verify `git status`
- [x] 1.3 Create `apps/` and `packages/` folders
- [x] 1.3 First commit
- [x] 1.4 Initialize Express API (`apps/api`)
- [x] 1.5 Initialize worker (`apps/worker`)
- [x] 1.6 Shared packages: `config`, `shared`, `database`, `ai`. ⚠️ `database` is now implemented; `ai` is still a placeholder (`export {};`).
- [ ] 1.7 Initialize Next.js frontend (`apps/web`): deferred to Phase 5

### Task 2: Infrastructure
- [x] Docker Compose (pgvector/pgvector:pg17 + redis:7-alpine, named volumes, healthchecks; MinIO added in Phase 2)
- [x] Environment validation (Zod), in the API only. ⚠️ The worker reads `process.env` without validation.
- [x] Pino logging (request serializer trimmed, authorization redacted). ⚠️ `pino-http` isn't given the configured logger, so request logs ignore its level and redaction; the redaction list also has a typo (`req.headers.cokkie`).
- [x] Health-check endpoint (liveness only; doesn't check PostgreSQL or Redis)
- [x] Centralized error handling (AppError, error middleware, spec section 9 format)
- [x] app.ts / server.ts split
- [x] Vitest + Supertest setup (replaces Jest)

### Task 3: Database
- [x] Prisma 7.10.1 setup (prisma.config.ts, pg driver adapter)
- [x] Initial migration (users, organizations, organization_members, workspaces)
- [x] Prisma client exported from `@insightflow/database`
- [ ] Enable pgvector extension (SQL migration, Phase 4). ⚠️ Corrected 2026-12-18: previously ticked, but no migration runs `CREATE EXTENSION vector`. Only the Docker image supports it.
- [ ] Row-Level Security. ⚠️ Corrected 2026-12-18: previously ticked, but not implemented. Deferred to Phase 6 by [ADR 0001](adr/0001-defer-rls.md).

### Task 4/5: Auth
- [x] 4.1 RefreshToken model + migration
- [x] 4.2 Password hashing (Argon2id)
- [x] 4.3 JWT access tokens
- [x] 4.4 Register / login endpoints
- [x] 4.5 Refresh token rotation + logout
- [x] 4.6 Auth middleware + `GET /auth/me`
- [x] 4.7 Auth tests

### Task 6: Organizations and workspaces
- [x] Organization create, list and get; creator becomes OWNER
- [ ] Organization update and delete. ⚠️ Corrected 2026-12-18: previously covered by "Organization CRUD [x]", but no such endpoints exist.
- [x] Membership and roles (RBAC)
- [x] Workspace CRUD
- [x] Tenant isolation checks and tests

**Phase 1 completion criteria:** users can register, log in, create organizations and workspaces, and only access their own resources. **Met (verified by the test suite, 2026-12-18).**

---

## Phase 2: CSV Ingestion: implemented, hardening open

### Done
- [x] MinIO in Docker Compose for local S3-compatible storage (`4104b9b`)
- [x] Ingestion tables migration: `data_sources`, `ingestion_jobs`, `feedback` (`0ddb1b1`)
- [x] S3 storage wrapper (`11a8171`)
- [x] CSV preview endpoint (`578303c`)
- [x] Column mapping schema in `@insightflow/shared`, plus BullMQ dependencies (`600e1ee`)
- [x] `mapping` column on `ingestion_jobs` (`63139e2`)
- [x] Upload endpoint: mapping validation, S3 upload, transaction, enqueue (`5b958f2`)
- [x] Row normalization with unit tests (`539d56c`)
- [x] CSV processor and BullMQ worker (`be396ca`)
- [x] Ingestion job list, get and retry endpoints, with tests (`c5994a6`, `d739903`)
- [x] Duplicate-row tracking (`duplicate_rows` column + worker counting) (`3e005e9`)

### Hardening gaps (open)
- [ ] **Critical:** wrap the worker's async `failed` handler in try/catch (a deleted job row can cause an unhandled rejection that stops the worker)
- [ ] **Critical:** correct `processedRows`/`duplicateRows` after partial retries (count `feedback` rows by `ingestion_job_id`)
- [ ] **Critical:** recover jobs stuck in `PENDING` when the enqueue fails after the database commit (sweeper or transactional outbox)
- [ ] Persist the failure reason on `ingestion_jobs`
- [ ] Progress updates during processing; reset counters on retry
- [ ] Validate the worker's environment and `job.mapping` with Zod
- [ ] Tests for `csv.processor.ts` and the worker failure handling
- [ ] Script to create the MinIO bucket (currently manual, see the README)
- [ ] Endpoint to read ingested feedback

---

## Phases 3 to 6 (not started)
- [ ] Phase 3: Multi-Provider AI Integration. `packages/ai` is an empty placeholder; plan in [handover-audit.md §11](handover-audit.md#11-phase-3-plan-aiprovider-zod-schemas-fake-provider-pipeline-tests).
- [ ] Phase 4: Intelligence Engine (includes enabling pgvector)
- [ ] Phase 5: Frontend Dashboard and AI Assistant (includes Next.js setup)
- [ ] Phase 6: Testing and Production Deployment (includes Row-Level Security per ADR 0001)

---

## Dependencies installed
- Root: pnpm 11.1.3 (pinned via packageManager)
- apps/api: express 5, cors, helmet, zod 4, pino, pino-http, cookie-parser, jose, argon2, multer, csv-parse, bullmq, @aws-sdk/client-s3, ioredis (listed, but not imported directly); dev: pino-pretty, supertest, vitest, typescript 7, tsx, @types/node 24, @types/express, @types/cors, @types/cookie-parser, @types/multer, @types/supertest
- apps/worker: bullmq, csv-parse, @aws-sdk/client-s3, @insightflow/database; dev: typescript 7, tsx, vitest, @types/node 24
- packages/shared: zod 4; dev: typescript 7, @types/node 24
- packages/ai (dev only): typescript 7, @types/node 24
- packages/database: @prisma/client 7.10.1, @prisma/adapter-pg 7.10.1, pg; dev: prisma 7.10.1, tsx, @types/pg, typescript 7
- Build scripts approved in pnpm-workspace.yaml: esbuild, @prisma/engines, prisma, argon2, msgpackr-extract

## Local services
- postgres (pgvector) on :5433, redis on :6378 (6379 is used by another local container, redis_cache)
- MinIO: S3 API on :9000, web console on :9001. The bucket named by `S3_BUCKET` must be created manually (see README).
- Test database: a separate database named by `TEST_DATABASE_URL` on the same Postgres server; it must be created and migrated (see README).

## Migrations
- 20261116104044_init: users, organizations, organization_members, workspaces
- 20261117100450_add_refresh_tokens: refresh_tokens
- 20261127131625_add_ingestion_tables: data_sources, ingestion_jobs, feedback (unique workspace_id + content_hash)
- 20261129083540_add_job_mappingpnpm: ingestion_jobs.mapping (JSONB). ⚠️ The folder name has an accidental "pnpm" suffix.
- 20261201070418_add_duplicate_rows: ingestion_jobs.duplicate_rows

## API endpoints implemented (23)
All paths are under `/api/v1`.
- GET /health
- POST /auth/register, POST /auth/login, POST /auth/refresh, POST /auth/logout, GET /auth/me
- POST /organizations, GET /organizations, GET /organizations/:id
- GET /organizations/:id/members, POST /organizations/:id/members, PATCH /organizations/:id/members/:userId, DELETE /organizations/:id/members/:userId
- GET /organizations/:id/workspaces, POST /organizations/:id/workspaces, GET/PATCH/DELETE /organizations/:id/workspaces/:workspaceId
- POST …/workspaces/:workspaceId/ingestion/preview, POST …/ingestion/upload, GET …/ingestion, GET …/ingestion/:jobId, POST …/ingestion/:jobId/retry

## Known bugs / notes
- Test runner is Vitest instead of Jest (spec deviation: ts-jest vs TypeScript 7 compatibility unverified).
- Prisma 7.10.1 pinned exactly (CLI, client, adapter). `latest` resolved to an 8.0 RC, which we avoided.
- Generated Prisma client (`src/generated/prisma`) is not committed: run `pnpm --filter @insightflow/database db:generate` after clone and in CI. (⚠️ Corrected: there is no root-level `pnpm db:generate` script.)
- Source-level workspace consumption verified for types and for Prisma client at runtime via tsx.
- Next.js deferred to Phase 5.
- Lessons: check file location and that the editor saved before debugging tooling; paste code blocks instead of retyping.
- Bug (verified 2026-12-18): PATCH/DELETE `/organizations/:id/members/:userId` with a malformed `:userId` returns 500 instead of 404.
- Concurrent duplicate requests (register, add member, organization slug) can return 500 instead of 409, because Prisma P2002 isn't mapped.
- No build/start scripts, Dockerfiles, CI or linter yet; the apps run only via `tsx`.
- The repository has no git remote configured (as of 2026-12-18).

---

## Corrections log
- **2026-12-18:** Document re-verified against the code at `3e005e9`:
  - Header updated (it previously said Phase 1 / Task 5 / commit `04799f5`).
  - pgvector and RLS unticked, with notes.
  - "Organization CRUD" split into what exists and what doesn't.
  - Phase 2 checklist and hardening gaps added.
  - Phase 3 checkbox syntax fixed (`[]`); the heading "Phases 2 to 6 (not started)" renamed to "Phases 3 to 6", since Phase 2 is implemented.
  - Dependencies, local services, migrations (1 → 5) and endpoints (1 → 23) brought up to date; `db:generate` command corrected.
  - No earlier information was removed.
