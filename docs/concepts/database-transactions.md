# Database Transactions

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`.

## What a transaction is

A **transaction** groups several database operations so they behave as **one unit**: either all of them take effect, or none do. The classic example is a bank transfer. "Subtract from A" and "add to B" must never half-happen.

### ACID in plain words

| Letter | Meaning | In practice |
|---|---|---|
| **A**tomicity | all or nothing | If creating the ingestion job fails, the data source created just before it is rolled back too |
| **C**onsistency | constraints always hold | Unique and foreign-key constraints are checked; a violation aborts the transaction |
| **I**solation | concurrent transactions don't see each other's half-done work | Defined by the isolation level (below) |
| **D**urability | once committed, it survives crashes | PostgreSQL's write-ahead log |

## Transactions in this codebase

### 1. Interactive transaction: upload ([ingestion.service.ts](../../apps/api/src/modules/ingestion/ingestion.service.ts))

```ts
const job = await prisma.$transaction(async (tx) => {
  const source = await tx.dataSource.create({ data: { … sourceType: "CSV" } });
  return tx.ingestionJob.create({ data: { …, dataSourceId: source.id, fileKey, mapping: parsed.data } });
});
```

- An **interactive** transaction: you get a `tx` client, and every query made through `tx` belongs to one transaction. Prisma commits when the callback returns and rolls back if it throws.
- **Why here:** a job must never exist without its source, and vice versa.
- Rule: use `tx`, not the global `prisma`, inside the callback. Queries on `prisma` run **outside** the transaction.

### 2. Batch transaction: list + count ([ingestion.repository.ts](../../apps/api/src/modules/ingestion/ingestion.repository.ts))

```ts
prisma.$transaction([
  prisma.ingestionJob.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" }, skip, take }),
  prisma.ingestionJob.count({ where: { workspaceId } }),
]),
```

- A **batch** (array) transaction: the queries are sent together and run in one transaction.
- **Subtlety:** PostgreSQL's default isolation is **READ COMMITTED**, where *each statement* sees the latest committed data. A job inserted between the two statements can make `total` disagree with the page by one. For pagination metadata that's acceptable. For a guaranteed snapshot you'd need `REPEATABLE READ`.

### 3. Nested write: organization + owner ([organizations.repository.ts](../../apps/api/src/modules/organizations/organizations.repository.ts))

```ts
prisma.organization.create({
  data: { name, slug, members: { create: { userId, role: "OWNER" } } },
});
```

Prisma runs a create with nested creates **atomically**. You can't end up with an organization that has no owner.

### 4. Single statements are atomic too

`createMany({ data: batch, skipDuplicates: true })` is one `INSERT … ON CONFLICT DO NOTHING` statement. It inserts all its non-conflicting rows or none. But **the batches are separate statements, not one transaction**. If batch 3 fails, batches 1–2 **stay committed**. That's what causes the duplicate-counter error on retry ([07-data-normalization.md](../implementation/07-data-normalization.md)). It's arguably the *right* choice for big files (no giant transaction), as long as the counting accounts for it.

## Isolation levels in one table

| Level (PostgreSQL) | Each statement sees… | Typical anomaly prevented |
|---|---|---|
| READ COMMITTED (**default**) | data committed before that statement began | dirty reads |
| REPEATABLE READ | one snapshot for the whole transaction | non-repeatable reads |
| SERIALIZABLE | as if transactions ran one at a time; may abort with a serialization error you must retry | write skew (e.g. the "two owners demote each other" case) |

## Check-then-act races

A **race condition** happens when the outcome depends on timing. Several places here use **check-then-act** without a transaction or lock:

| Code | Check | Act | Race outcome |
|---|---|---|---|
| `authService.register` | `findUserByEmail` → none | `createUser` | Two simultaneous sign-ups: the second violates `UNIQUE(email)` → Prisma **P2002** → 500 (not 409) |
| `organizationsService.addMember` | `findMembership` → none | `addMember` | Same pattern → 500 |
| `uniqueSlug` → `createWithOwner` | slug free? | insert | Same pattern → 500 |
| `changeRole` / `removeMember` | `countOwners() > 1` | demote or remove | 🔍 Two owners demote each other at once: both see 2 owners → **zero owners left** |
| `authService.refresh` | token not revoked | revoke + issue | 🔍 Two concurrent refreshes might both succeed |

**How to fix each kind:**

1. **Let the constraint decide.** Keep the unique index (already there), and map Prisma `P2002` to `409` in the error handler. Simple and race-free.
2. **Conditional writes.** `UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, then check the affected row count.
3. **Locks or stronger isolation.** For the owner count: in a transaction, `SELECT … FROM organization_members WHERE organization_id = $1 AND role = 'OWNER' FOR UPDATE`, re-check, then update. Or run the transaction at `SERIALIZABLE` and retry on serialization failures.

## Transactions can't span different systems

The upload touches **three** systems: MinIO, PostgreSQL and Redis. A PostgreSQL transaction covers only PostgreSQL:

```
storage.put()          ← MinIO   (no rollback if the next step fails → orphan file)
prisma.$transaction()  ← PostgreSQL
ingestionQueue.add()   ← Redis   (if this fails, the committed job is stuck PENDING)
```

This is the **dual-write problem**. Standard solutions:

| Pattern | Idea |
|---|---|
| **Transactional outbox** | In the same database transaction, insert an `outbox` row ("enqueue job X"). A separate relay reads the outbox and publishes to Redis, retrying until it succeeds. |
| **Sweeper / reconciliation** | A periodic task re-enqueues jobs that have been `PENDING` for more than N minutes |
| **Database-native queue** | Use PostgreSQL itself as the queue (pg-boss), so job creation and enqueue share one transaction |
| **Cleanup jobs** | Delete storage objects with no matching job (for orphan files) |

None of these is implemented yet. See [things-i-need-to-improve.md](../learning/things-i-need-to-improve.md).

## Common interview questions

1. *What is a transaction and why use one?* A unit of work that is all-or-nothing. Used here so a job and its data source are created together.
2. *Interactive vs batch transactions in Prisma?* Interactive: a callback with `tx`, where logic can depend on earlier results. Batch: an array of independent queries run together.
3. *What's PostgreSQL's default isolation level?* READ COMMITTED.
4. *How do you prevent duplicate sign-ups under concurrency?* A unique index as the source of truth, catching the violation and returning 409.

## Advanced follow-ups

- *Why not wrap the whole CSV insert in one transaction?* Long transactions hold locks and bloat the write-ahead log. If they fail, all progress is lost. Batching with idempotent inserts is more robust; the counting just has to be correct.
- *Can you make "S3 upload + database row" atomic?* Not truly. Order the steps so failures are recoverable (upload first, orphan cleanup later), or record intent in the database first and reconcile.
- *When would you use SERIALIZABLE?* For invariants spanning multiple rows (like "at least one owner"), when you can retry on serialization failure.
