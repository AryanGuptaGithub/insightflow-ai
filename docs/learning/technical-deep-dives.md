# Technical Deep Dives

> Part of the [InsightFlow AI Engineering Handbook](README.md). Verified against commit `3e005e9` (2026-12-18).
>
> Each deep dive gives you a 10-minute answer to a senior-level "go deeper" question: **how it works → why → where it breaks → how to fix it**. Markers: ✅ verified by tests or by running code, 🔍 reasoned from code (not reproduced), 💡 recommendation (not implemented).

---

## 1. Refresh-token rotation and reuse detection

**How it works.** A refresh token is 32 random bytes (`randomBytes(32).toString("base64url")`). The database stores only `sha256(token)` in `refresh_tokens`, together with `family_id`, `expires_at` and `revoked_at`.

| Event | Effect on the family |
|---|---|
| Login or registration | new `family_id = randomUUID()` |
| Refresh with a valid token | revoke that token, insert a new one in the same family |
| Refresh with a **revoked** token | **revoke every un-revoked token in the family** → 401 |
| Logout | revoke the whole family, clear the cookie |

**Why families?** Rotation alone tells you a token was reused, but not which copy is legitimate. Revoking the family stops both the thief and the user. The user just logs in again; the thief can't.

✅ Tested: "revokes the whole family when an old token is reused" (old token → 401, then the newest token → 401).

**Where it breaks.**
- 🔍 **Concurrent refresh.** `findRefreshTokenByHash` → check `revokedAt` → `revokeToken` → `issueRefreshToken` is a check-then-act sequence with no transaction. Two tabs refreshing at the same moment can both pass the check (two live tokens), or one can see the other's revocation and trigger a false theft detection.
- A thief who refreshes **before** the user keeps access until the user's next refresh.
- Access tokens can't be revoked during their 15-minute life.
- Revoked and expired rows accumulate forever.

**💡 How to fix.**
```sql
-- atomic "claim" of the presented token
UPDATE refresh_tokens SET revoked_at = now()
WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
RETURNING user_id, family_id;
-- 1 row → issue the next token; 0 rows → look it up again to decide: reuse, expired or unknown
```
Optionally allow a short grace window for the immediately-previous token, to tolerate two tabs. Add a nightly cleanup of rows past expiry.

**What to say:** "Rotation limits the life of a stolen token; families let me react to reuse without knowing which copy is legitimate. The weak spot is concurrency, and I'd fix it with a conditional update."

---

## 2. Tenant isolation end to end

**Threat model.** User B (a real, logged-in user of org B) tries to read or change org A's data by editing ids in URLs.

**Defences, in request order:**
1. `authenticate`: B is B (JWT `sub`).
2. `requireMembership`: `:id` must be a UUID, and B must have a membership row for it, **else 404**. It sets `req.organizationId`, the only tenant context used downstream.
3. `requireRole`: write permission.
4. Parent-scoped lookups:
   - `workspace.findFirst({ where: { id: workspaceId, organizationId } })`
   - `ingestionJob.findFirst({ where: { id: jobId, workspaceId } })`, after the workspace has passed step 4's first check.
5. Writes use ids that came from those lookups (e.g. the worker uses `job.workspaceId`).

✅ Tests prove: other tenant's org → 404; malformed id → same 404; org A's workspace through org B's URL (GET, PATCH, DELETE) → 404; another workspace's job → 404; another tenant's workspace on preview and upload → 404.

**Where it breaks.**
- Every *future* query must remember step 4. Nothing in the database enforces it.
- ✅ `:userId` on member PATCH/DELETE isn't UUID-checked → 500 (an inconsistency, not a leak).
- 🔍 The owner-count invariant can be broken by concurrent demotions.

**💡 How to strengthen.** Postgres RLS (Phase 6, [ADR 0001](../adr/0001-defer-rls.md)):
- Policies on every tenant table.
- `set_config('app.organization_id', $1, true)` inside a per-request transaction.
- A non-superuser database role.
- Tests that run a query *without* setting the context and expect zero rows.

Meanwhile, make repository functions **require** a tenant id parameter, so forgetting it becomes a type error.

---

## 3. Ingestion reliability: the failure matrix

The upload touches three systems in sequence, and no transaction spans them.

```mermaid
flowchart LR
    A["A. PutObject<br/>(MinIO)"] --> B["B. $transaction<br/>DataSource + IngestionJob<br/>(PostgreSQL)"] --> C["C. queue.add<br/>(Redis)"] --> D["D. worker processes<br/>(PostgreSQL + MinIO)"]
```

| Failure at | State left | User sees | Auto-recovery | Manual recovery |
|---|---|---|---|---|
| A | nothing | 500 | — | upload again |
| B | 🔍 orphan file in MinIO | 500 | none | upload again (the orphan stays) |
| C | 🔍 job row `PENDING`, no queue message | 500 | **none** | **none**: retry requires `FAILED` |
| D, transient | `PROCESSING`, retried 5 s then 10 s later | `PROCESSING` | ✅ BullMQ retries | — |
| D, all attempts | `FAILED` (no reason stored) | `FAILED` | — | `POST /retry` |
| D after partial insert | data correct, 🔍 counters wrong | wrong numbers | — | — |
| Worker process dies | job stalls → re-delivered after the lock expires (30 s) | `PROCESSING` longer | ✅ stalled recovery | — |

**💡 Fix options, cheapest first:**
1. **Sweeper:** a repeatable BullMQ job that finds `PENDING` jobs older than N minutes and re-enqueues them (deterministic jobId → safe).
2. Allow `POST /retry` for stale `PENDING` jobs.
3. **Transactional outbox:** insert `outbox(job_id)` inside transaction B; a relay publishes and deletes. Guarantees eventual enqueue.
4. **Postgres-backed queue** (pg-boss): enqueue inside transaction B itself.
5. Orphan cleanup: a periodic diff of storage keys vs `ingestion_jobs.file_key`, or a "pending uploads" prefix with an S3 lifecycle rule.

**What to say:** "Each step can fail independently. I know which states are recoverable, and the stuck-PENDING case is the one I'd fix first, with a sweeper, then an outbox."

---

## 4. De-duplication and the duplicate counter

**Key design.** `contentHash = sha256((externalId ? externalId + "\n" : "") + lowercase(cleanedContent))`. Uniqueness is enforced by `UNIQUE(workspace_id, content_hash)`. Inserts use `createMany({ skipDuplicates: true })` → `INSERT … ON CONFLICT DO NOTHING`.

✅ Verified behaviours: case-insensitive; whitespace-insensitive (because of `clean`); punctuation-sensitive; Unicode-form-sensitive (NFC ≠ NFD); different external ids → different rows.

**Why the separator is safe:** `clean()` replaces every newline with a space in both parts, so the `\n` between them can't appear inside either part.

**The counter bug, as numbers** (🔍 reasoned):

| | inserted this attempt | `duplicateRows = valid − inserted` |
|---|---|---|
| Attempt 1: 1,000 of 1,200 inserted, then a crash | (not saved) | — |
| Attempt 2: the first 1,000 now conflict **with themselves** | 200 | **1,000** ❌ |
| Correct | 1,200 | 0 |

**💡 Fix.** After the loop:
```ts
const processed = await prisma.feedback.count({ where: { ingestionJobId: job.id } });
// duplicateRows = valid - processed  → now correct no matter how many attempts ran
```
(This counts rows owned by this job. Duplicates are then exactly the valid rows that conflicted with *other* jobs or with earlier rows in the same file.)

**The product question hiding here.** Without an external id, every "Great" from different customers collapses into one row, which understates volume in analytics. Options: require an id for de-duplication; hash `customerId` or `submittedAt` too; de-duplicate only within one upload; or keep all rows and flag duplicates.

---

## 5. BullMQ retry semantics and the `failed` handler

**Verified against the BullMQ 6.7.10 source:**
- `Worker.handleFailed` → `job.moveToFailed(err)` → `attemptsMade += 1` → either `moveToDelayed` (retry) or `moveToFailed` (final) → **then** `emit('failed', job, err)`.
- So `failed` fires after **every** attempt, and the handler correctly gates on `job.attemptsMade >= job.opts.attempts`.
- Backoff: `2^(attemptsMade−1) × 5000` → 5 s, then 10 s.
- Stalled defaults: `lockDuration` 30 s, `stalledInterval` 30 s, `maxStalledCount` 1.

**The crash path** (🔍 reasoned, not reproduced):
1. A workspace is deleted → cascade deletes `ingestion_jobs` row X.
2. A queued job for X runs → `findUnique` → null → `throw new Error("Ingestion job X not found")`.
3. Retried twice more (pointless: it can never succeed).
4. The final `failed` → handler → `prisma.ingestionJob.update({ where: { id: X } })` → Prisma "record not found".
5. The handler is an `async` function passed to an EventEmitter. Nobody awaits it → **unhandled rejection** → Node's default (since v15) terminates the process.

**💡 Fix.**
```ts
worker.on("failed", async (job, err) => {
  try {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await prisma.ingestionJob.updateMany({        // no throw when 0 rows match
        where: { id: job.data.ingestionJobId },
        data: { status: "FAILED", completedAt: new Date() /*, failureReason: err.message */ },
      });
    }
  } catch (e) { /* log with job id, never rethrow */ }
});
```
Also throw BullMQ's `UnrecoverableError` for permanent conditions (missing row, missing mapping), so they skip retries. **Careful:** the job then fails with `attemptsMade < attempts`, so the handler's condition must also cover unrecoverable failures.

---

## 6. Error-handling design

**Shape:** services throw `AppError(status, code, message)` → Express 5 forwards async throws → one `errorHandler`:
- `AppError` → its status, `{ success:false, message, error:{ code } }`
- `MulterError` → 413 `FILE_TOO_LARGE` or 422 `INVALID_UPLOAD`
- anything else → logged, then 500 `INTERNAL_ERROR` with a generic message

**Why it's good:** one envelope for clients; machine-readable codes; no internal leakage; services stay free of HTTP objects.

**Where it breaks (✅ verified, or 🔍 reasoned):**
- ✅ A database-level error from user input → 500 (malformed `:userId`).
- 🔍 Unique-constraint races → 500 instead of 409.
- Validation messages lose their field paths.
- `console.error` duplicates `logger.error`; there's no request id in the error log.

**💡 Improvements:** map Prisma error codes (`P2002` → 409, `P2025` → 404); include `issues[{ path, message }]` for 422; log with `req.id`; a reusable `validateParams`/`validateQuery`.

---

## 7. Thought experiment: scaling ingestion (💡 all recommendations)

| Limit today | Why it's fine now | At scale, change to |
|---|---|---|
| 5 MB in-memory upload | small files, simple | presigned direct-to-S3 upload; the API only records metadata |
| `csv-parse/sync` on the whole file | the worker is a separate process | a streaming parser; process in chunks |
| `createMany` batches of 500 | fewer round trips than per-row inserts | `COPY` into an unlogged staging table → `INSERT … SELECT … ON CONFLICT DO NOTHING` |
| Counters only at the end | simple | per-batch progress updates; a resumable checkpoint |
| Concurrency 2, FIFO | fine for a few users | more worker processes; per-tenant fairness (groups or rate limits); size-based priority |
| One Prisma pool per process | small | size pools against Postgres `max_connections`; PgBouncer |

**What to say:** "I designed for correctness first: idempotent inserts, a database-enforced de-duplication key, and a claim-check queue. The scaling path is clear: move the bytes out of the API, stream instead of buffering, and do set-based inserts."
