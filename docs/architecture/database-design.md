# Database Design

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).

## Overview

| Item | Value |
|---|---|
| Database | PostgreSQL 17, from the `pgvector/pgvector:pg17` Docker image |
| ORM | Prisma **7.10.1**, pinned exactly. Uses the `prisma-client` generator and the `@prisma/adapter-pg` driver adapter. |
| Schema file | [packages/database/prisma/schema.prisma](../../packages/database/prisma/schema.prisma) |
| Migrations | [packages/database/prisma/migrations](../../packages/database/prisma/migrations), **5 migrations**, all applied (verified with `prisma migrate status` on the dev and test databases) |
| Client export | [packages/database/src/index.ts](../../packages/database/src/index.ts) |

**Key terms:**
- An **ORM** (Object-Relational Mapper) lets you query tables through typed objects (`prisma.user.findUnique(...)`) instead of hand-written SQL.
- A **migration** is a versioned SQL file that moves the database from one schema version to the next. Prisma generates them from changes to `schema.prisma`.

## Entity-relationship diagram

```mermaid
erDiagram
    users ||--o{ organization_members : "has"
    organizations ||--o{ organization_members : "has"
    organizations ||--o{ workspaces : "owns"
    users ||--o{ refresh_tokens : "has"
    workspaces ||--o{ data_sources : "has"
    workspaces ||--o{ ingestion_jobs : "has"
    workspaces ||--o{ feedback : "has"
    data_sources ||--o{ ingestion_jobs : "produces"
    data_sources ||--o{ feedback : "origin of"
    ingestion_jobs ||--o{ feedback : "inserted"
    users ||--o{ ingestion_jobs : "created (RESTRICT)"

    users {
        uuid id PK
        text name
        text email UK
        text password_hash
        timestamp created_at
        timestamp updated_at
    }
    organizations {
        uuid id PK
        text name
        text slug UK
        timestamp created_at
    }
    organization_members {
        uuid id PK
        uuid user_id FK
        uuid organization_id FK
        enum role "OWNER|ADMIN|MEMBER|VIEWER"
        timestamp created_at
    }
    workspaces {
        uuid id PK
        uuid organization_id FK
        text name
        text description "nullable"
        timestamp created_at
    }
    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid family_id
        text token_hash UK
        timestamp expires_at
        timestamp revoked_at "nullable"
        timestamp created_at
    }
    data_sources {
        uuid id PK
        uuid workspace_id FK
        text name
        text source_type "free text, e.g. CSV"
        text status "default ACTIVE"
        timestamp created_at
    }
    ingestion_jobs {
        uuid id PK
        uuid workspace_id FK
        uuid data_source_id FK
        uuid created_by_id FK
        text file_key
        jsonb mapping "nullable"
        enum status "PENDING|PROCESSING|COMPLETED|FAILED"
        int total_rows
        int processed_rows
        int failed_rows
        int duplicate_rows
        timestamp created_at
        timestamp completed_at "nullable"
    }
    feedback {
        uuid id PK
        uuid workspace_id FK
        uuid data_source_id FK
        uuid ingestion_job_id FK
        text external_id "nullable"
        text customer_id "nullable"
        text content
        text content_hash
        int rating "nullable"
        text product "nullable"
        timestamp submitted_at "nullable"
        timestamp created_at
    }
```

## The tenancy hierarchy in the data

```
organization            ← the tenant (a company using the product)
 ├── organization_members (user + role)   ← who belongs, and with what permissions
 └── workspaces         ← sub-areas inside a tenant (e.g. "Support", "Mobile app")
      ├── data_sources  ← one per uploaded file today
      ├── ingestion_jobs← one per upload (status + counters)
      └── feedback      ← the actual customer comments
```

`feedback` has its own `workspace_id` even though you could reach it through `ingestion_job_id`. This **denormalization** (storing a value you could derive) makes the most common future query, "all feedback in this workspace", a simple indexed filter with no join. It also makes the de-duplication constraint possible: `UNIQUE (workspace_id, content_hash)`.

## Tables explained

| Table | Purpose | Notable constraints |
|---|---|---|
| `users` | Accounts | `UNIQUE(email)`. The email is lower-cased by Zod before it reaches the database. |
| `organizations` | Tenants | `UNIQUE(slug)`, a URL-friendly name like `acme-inc` |
| `organization_members` | Join table between users and organizations, with a role | `UNIQUE(user_id, organization_id)`: a user is a member at most once |
| `workspaces` | Sub-containers within an organization | Index on `organization_id` |
| `refresh_tokens` | One row per issued refresh token. Stores only the SHA-256 **hash**. | `UNIQUE(token_hash)`; indexes on `user_id` and `family_id` |
| `data_sources` | Where feedback came from. One per CSV upload today. | `source_type` and `status` are plain `TEXT`, not enums |
| `ingestion_jobs` | One upload's processing record | `mapping` is `JSONB`; index on `(workspace_id, created_at)` |
| `feedback` | Normalized customer comments | `UNIQUE(workspace_id, content_hash)`; index on `(workspace_id, submitted_at)` |

## Relationships and delete behaviour

**Key term:** `ON DELETE CASCADE` means "when the parent row is deleted, delete the children too". `RESTRICT` means "refuse to delete the parent while children exist".

| Child → parent | On delete of parent |
|---|---|
| `organization_members` → `users` / `organizations` | CASCADE |
| `workspaces` → `organizations` | CASCADE |
| `refresh_tokens` → `users` | CASCADE |
| `data_sources`, `ingestion_jobs`, `feedback` → `workspaces` | CASCADE |
| `ingestion_jobs`, `feedback` → `data_sources` | CASCADE |
| `feedback` → `ingestion_jobs` | CASCADE |
| `ingestion_jobs.created_by_id` → `users` | **RESTRICT** (Prisma's default for a required relation without `onDelete`) |

Consequences to know:
- **Deleting a workspace** removes all of its sources, jobs and feedback in one statement. It does **not** delete the CSV files in MinIO (they're orphaned), and it doesn't remove queued BullMQ jobs, which will then fail with "job not found".
- **Deleting a user** would be blocked if they ever created an ingestion job. There's no delete-user endpoint today. The test suites delete organizations **before** users so the cascade clears jobs first.
- There's no delete-organization endpoint either. Organization deletion only happens in tests.

## Indexes and why each exists

**Key term:** an **index** is a sorted lookup structure that lets PostgreSQL find rows without scanning the whole table. A `UNIQUE` constraint is backed by an index automatically.

| Index | Serves this query |
|---|---|
| `organization_members (user_id, organization_id)` unique | `requireMembership`, called on every tenant-scoped request |
| `organization_members (organization_id)` | list members of an organization |
| `workspaces (organization_id)` | list workspaces of an organization |
| `refresh_tokens (token_hash)` unique | find the token presented in the cookie |
| `refresh_tokens (family_id)` | revoke a whole token family (logout, theft detection) |
| `ingestion_jobs (workspace_id, created_at)` | list jobs newest-first per workspace |
| `feedback (workspace_id, content_hash)` unique | **de-duplication**: `INSERT … ON CONFLICT DO NOTHING` relies on it |
| `feedback (workspace_id, submitted_at)` | not used yet; prepared for time-range analytics |

## Conventions in the schema

- **snake_case in SQL, camelCase in TypeScript.** `@map("password_hash")` and `@@map("users")` translate between them.
- **UUID primary keys** (`@id @default(uuid()) @db.Uuid`). The migrations show `"id" UUID NOT NULL` with **no database default**: Prisma generates the UUID in the application. Rows inserted with raw SQL must supply their own id.
- `updated_at` (on `users` only) is set by Prisma's `@updatedAt`, not by a database trigger.
- Timestamps are `TIMESTAMP(3)` (millisecond precision, **without time zone**). Prisma writes them in UTC.
- **No soft deletes.** Deletes are real, and cascades are real.

## Migration history

| # | Folder | What it did |
|---|---|---|
| 1 | `20261116104044_init` | `OrganizationRole` enum; `users`, `organizations`, `organization_members`, `workspaces` |
| 2 | `20261117100450_add_refresh_tokens` | `refresh_tokens` |
| 3 | `20261127131625_add_ingestion_tables` | `IngestionStatus` enum; `data_sources`, `ingestion_jobs`, `feedback` (with the dedup unique index) |
| 4 | `20261129083540_add_job_mappingpnpm` | `ingestion_jobs.mapping JSONB` (the folder name contains an accidental `pnpm` suffix) |
| 5 | `20261201070418_add_duplicate_rows` | `ingestion_jobs.duplicate_rows INTEGER NOT NULL DEFAULT 0` |

None of them enables `pgvector`, adds vector columns, or creates Row-Level Security policies.

## The Prisma client setup

```ts
// packages/database/src/index.ts
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient(): PrismaClient {
    const connectionString = process.env["DATABASE_URL"];
    if (!connectionString) {
        throw new Error("DATABASE_URL is not set");
    }
    return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? createClient();

if (process.env["NODE_ENV"] !== "production") {
    globalForPrisma.prisma = prisma;
}
```

- **Driver adapter:** Prisma 7 runs SQL through the ordinary `pg` Node.js driver, wrapped by `PrismaPg`. Database errors therefore surface as `DriverAdapterError` from `PrismaPgAdapter`; that's what the audit probe saw for an invalid UUID.
- **Singleton on `globalThis`:** in development, hot reload (`tsx watch`) can re-run modules. Caching the client on `globalThis` stops each reload from opening a new connection pool.
- The client is created **when the module is first imported**, so `DATABASE_URL` must already be set by then.

## Design decisions and trade-offs

| Decision | Why it's reasonable | Trade-off |
|---|---|---|
| One shared schema for all tenants (a tenant-id column) | Simplest to operate; one migration path | Isolation depends on every query filtering correctly. RLS is deferred ([ADR 0001](../adr/0001-defer-rls.md)). |
| De-duplicate with a unique index on `(workspace_id, content_hash)` | The database enforces it even under concurrency or retries | Identical short texts with no external id collapse into one row (see [07-data-normalization.md](../implementation/07-data-normalization.md)) |
| Store the mapping as `JSONB` on the job | The worker needs the exact mapping used for that upload; the shape may evolve | No database-level validation of its shape. The worker casts it without checking. |
| Counters on the job row | One cheap read for the job status endpoint | Written only at completion, so there's no progress while processing. They can be wrong after partial retries. |
| `source_type`/`status` as `TEXT` | Flexible while only CSV exists | Typos aren't caught. An enum is likely better once more sources exist. |
| Hash refresh tokens with SHA-256 | A leaked database doesn't leak usable tokens | none significant (the token is 256-bit random, so a fast hash is enough) |

## What's missing (planned or recommended)

- ❌ `CREATE EXTENSION vector` and embedding columns (planned for the AI phases).
- ❌ Tables for AI results (e.g. per-feedback sentiment and topics), planned for Phase 3/4.
- ❌ Row-Level Security policies (Phase 6, per ADR 0001).
- ❌ A failure-reason column on `ingestion_jobs`. The reason exists only in Redis.
- ❌ Cleanup of expired or revoked refresh tokens. The table grows forever.

## Interview questions on this design

1. *Why is `workspace_id` on `feedback` when you can join through the job?* Fast workspace filtering, and the de-duplication constraint needs it.
2. *How do you guarantee no duplicate feedback rows under concurrent uploads?* A unique index plus `ON CONFLICT DO NOTHING`. The database is the arbiter, not application code.
3. *What happens to files when a workspace is deleted?* Database rows cascade; MinIO objects are orphaned today. You'd fix it with an async cleanup job or an S3 lifecycle rule.
4. *Why UUIDs instead of auto-increment ids?* No guessable sequential ids across tenants, they can be generated without a database round trip, and they're safe to expose in URLs. The trade-off is larger indexes.
