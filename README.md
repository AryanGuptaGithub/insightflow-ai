# InsightFlow AI

AI-powered multi-tenant customer intelligence platform.

Turns raw customer feedback (CSV uploads today, more sources later) into
sentiment analysis, recurring-issue detection, and evidence-backed
business recommendations.

> **Current state:** the backend foundation (auth, organizations, roles, workspaces) and the CSV ingestion pipeline are built and tested. **AI analysis, the web frontend and vector search are planned but not built yet.**

## Status

| Phase | State |
|---|---|
| 1. Project foundation | ✅ Done. Auth, organizations, roles, workspaces and tenant isolation, all covered by integration tests. The pgvector extension and Row-Level Security are **not** enabled (RLS is deferred to Phase 6, see [ADR 0001](docs/adr/0001-defer-rls.md)). |
| 2. CSV ingestion | 🟡 Implemented (preview, column mapping, upload to MinIO, BullMQ worker, normalization, de-duplication, job status/retry), with **hardening gaps** (worker tests, retry counters, stuck-job recovery) |
| 3. Multi-provider AI | ❌ Not started (`packages/ai` is an empty placeholder) |
| 4. Intelligence engine | ❌ Not started |
| 5. Frontend dashboard (Next.js) | ❌ Not started (there is no `apps/web` yet) |
| 6. Testing & production deployment | ❌ Not started |

On 2026-12-18 (commit `3e005e9`), all 72 automated tests passed (63 API, 9 worker) and the typecheck was clean. Details: [docs/progress.md](docs/progress.md) and the [handover audit](docs/handover-audit.md).

## Engineering handbook

To understand how everything works, start at **[docs/learning/README.md](docs/learning/README.md)**. It covers the architecture, a deep dive into each feature, the core concepts, and interview preparation.

## Tech stack

**In use:** TypeScript, Node.js, pnpm monorepo · Express 5 · PostgreSQL 17 (pgvector Docker image) · Prisma 7.10.1 · BullMQ + Redis · MinIO (S3-compatible storage) · Zod · Argon2id + JWT (jose) · pino · Vitest + Supertest.

**Planned:** Next.js frontend (Phase 5) · AI providers (Phase 3) · pgvector embeddings (extension not yet enabled).

## Structure

- `apps/api`: Express REST API (auth, organizations, workspaces, ingestion)
- `apps/worker`: BullMQ worker that processes uploaded CSV files
- `apps/web`: *not created yet* (Next.js frontend, Phase 5)
- `packages/database`: Prisma schema, migrations, client
- `packages/shared`: Zod schemas and API response types
- `packages/config`: shared TypeScript configuration
- `packages/ai`: placeholder for the multi-provider AI package (Phase 3)
- `infrastructure/`: reserved for Docker and scripts (currently empty)
- `docs/`: [engineering handbook](docs/learning/README.md), [architecture](docs/architecture/system-overview.md), [implementation](docs/implementation/01-project-foundation.md) and [concept](docs/concepts/rest-api-design.md) docs, [progress](docs/progress.md), [ADRs](docs/adr/0001-defer-rls.md), [handover audit](docs/handover-audit.md)

## Setup

Prerequisites: Node.js ≥ 20 (developed on Node 24), pnpm 11.1.3 (pinned via `packageManager`; `corepack enable` picks it up), Docker.

1. **Install dependencies**
   ```bash
   pnpm install
   ```
2. **Create `.env`** from the template, and fill in your own values. Never commit `.env`.
   ```bash
   cp .env.example .env          # PowerShell: Copy-Item .env.example .env
   ```
   Notes:
   - `JWT_ACCESS_SECRET` must be at least 32 characters.
   - `S3_ENDPOINT` must point at the MinIO API port published by Docker Compose (9000).
   - `S3_ACCESS_KEY`/`S3_SECRET_KEY` must be credentials MinIO accepts.
   - The API tests expect Redis on `localhost:6378` (hard-coded in `apps/api/vitest.config.mts`).
3. **Start PostgreSQL, Redis and MinIO** (they need the values in `.env`):
   ```bash
   docker compose up -d
   ```
4. **Generate the Prisma client.** The generated code isn't committed.
   ```bash
   pnpm --filter @insightflow/database db:generate
   ```
5. **Apply migrations to the development database** (`DATABASE_URL`):
   ```bash
   pnpm --filter @insightflow/database db:migrate
   ```
6. **Create the MinIO bucket.** No script creates it, and uploads fail without it. This uses the `mc` client inside the MinIO container and the root credentials already in that container's environment. Replace `<S3_BUCKET>` with the bucket name from your `.env`:
   ```bash
   docker exec insightflow-minio sh -c 'mc alias set local http://localhost:9000 $MINIO_ROOT_USER $MINIO_ROOT_PASSWORD && mc mb --ignore-existing local/<S3_BUCKET>'
   ```
   (Alternatively, use the MinIO console at http://localhost:9001 if your MinIO version offers bucket creation there.)
7. **Create and migrate the test database.** The API tests use `TEST_DATABASE_URL`, a **separate** database. The tests delete data in it.
   ```bash
   # create it (use the database name at the end of TEST_DATABASE_URL, e.g. insightflow_test)
   docker exec insightflow-postgres sh -c 'createdb -U $POSTGRES_USER <test-db-name>'

   # apply migrations to it (a shell variable overrides the .env value)
   DATABASE_URL="<value of TEST_DATABASE_URL>" pnpm --filter @insightflow/database exec prisma migrate deploy
   ```
   PowerShell equivalent of the second command:
   ```powershell
   $env:DATABASE_URL = "<value of TEST_DATABASE_URL>"
   pnpm --filter @insightflow/database exec prisma migrate deploy
   Remove-Item Env:DATABASE_URL
   ```
8. **Check everything works**
   ```bash
   pnpm typecheck
   pnpm test
   ```

## Running locally

| What | Command |
|---|---|
| API (watch mode) | `pnpm dev:api` → `GET http://localhost:<PORT>/api/v1/health` (default `PORT` 4000) |
| Worker (watch mode) | `pnpm --filter @insightflow/worker dev` |
| Type-check all packages | `pnpm typecheck` |
| All tests | `pnpm test` |
| Validate the Prisma schema | `pnpm --filter @insightflow/database db:validate` |

There are no build or start scripts yet: both apps run from TypeScript source via `tsx`.
