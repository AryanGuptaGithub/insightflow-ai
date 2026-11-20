# InsightFlow AI: Development Progress

**Current phase:** 1: Project Foundation
**Current task:** Task 5: Auth (step 4.1, RefreshToken model)
**Last commit:** 04799f5

Legend: [x] done, [ ] pending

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
- [x] 1.6 Shared packages: `config`, `shared`, `database`, `ai` (database and ai are placeholders/in progress)
- [ ] 1.7 Initialize Next.js frontend (`apps/web`): deferred to Phase 5

### Task 2: Infrastructure
- [x] Docker Compose (pgvector/pgvector:pg17 + redis:7-alpine, named volumes, healthchecks)
- [x] Environment validation (Zod)
- [x] Pino logging (request serializer trimmed, authorization redacted)
- [x] Health-check endpoint
- [x] Centralized error handling (AppError, error middleware, spec section 9 format)
- [x] app.ts / server.ts split
- [x] Vitest + Supertest setup (replaces Jest)

### Task 3: Database
- [x] Prisma 7.10.1 setup (prisma.config.ts, pg driver adapter)
- [x] Initial migration (users, organizations, organization_members, workspaces)
- [x] Prisma client exported from `@insightflow/database`
- [x] Enable pgvector extension (SQL migration, Phase 4)
- [x] Row-Level Security (later migration)

### Task 4/5: Auth
- [x] 4.1 RefreshToken model + migration
- [x] 4.2 Password hashing (Argon2id)
- [x] 4.3 JWT access tokens
- [x] 4.4 Register / login endpoints
- [ ] 4.5 Refresh token rotation + logout
- [ ] 4.6 Auth middleware + `GET /auth/me`
- [ ] 4.7 Auth tests

### Task 6: Organizations and workspaces
- [ ] Organization CRUD, creator becomes OWNER
- [ ] Membership and roles (RBAC)
- [ ] Workspace CRUD
- [ ] Tenant isolation checks and tests

**Phase 1 completion criteria:** users can register, log in, create organizations and workspaces, and only access their own resources.

---

## Phases 2 to 6 (not started)
- [ ] Phase 2: CSV Ingestion
- [ ] Phase 3: Multi-Provider AI Integration
- [ ] Phase 4: Intelligence Engine
- [ ] Phase 5: Frontend Dashboard and AI Assistant (includes Next.js setup)
- [ ] Phase 6: Testing and Production Deployment

---

## Dependencies installed
- Root: pnpm 11.1.3 (pinned via packageManager)
- apps/api: express 5, cors, helmet, zod 4, pino, pino-http, pino-pretty (dev), supertest, vitest, typescript 7, tsx, @types/node 24
- apps/worker (dev): typescript 7, tsx, @types/node 24
- packages/shared, packages/ai (dev): typescript 7, @types/node 24
- packages/database: @prisma/client 7.10.1, @prisma/adapter-pg 7.10.1, pg; dev: prisma 7.10.1, tsx, @types/pg, typescript 7
- Build scripts approved in pnpm-workspace.yaml: esbuild, @prisma/engines, prisma

## Local services
- postgres (pgvector) on :5433, redis on :6378 (6379 is used by another local container, redis_cache)

## Migrations
- 20261116104044_init: users, organizations, organization_members, workspaces

## API endpoints implemented
- GET /api/v1/health

## Known bugs / notes
- Test runner is Vitest instead of Jest (spec deviation: ts-jest vs TypeScript 7 compatibility unverified).
- Prisma 7.10.1 pinned exactly (CLI, client, adapter). `latest` resolved to an 8.0 RC, which we avoided.
- Generated Prisma client (`src/generated/prisma`) is not committed: run `pnpm db:generate` after clone and in CI.
- Source-level workspace consumption verified for types and for Prisma client at runtime via tsx.
- Next.js deferred to Phase 5.
- Lessons: check file location and that the editor saved before debugging tooling; paste code blocks instead of retyping.