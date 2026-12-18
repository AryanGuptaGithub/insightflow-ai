# Idempotency and De-duplication

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`.

## Definitions

- **Idempotent operation:** doing it once or many times leaves the system in the **same state**. Setting `status = 'FAILED'` is idempotent; `counter = counter + 1` is not.
- **De-duplication:** recognising that two incoming items represent the **same thing** and keeping only one.

They're related but different:
- Idempotency is about **repeating an operation** (a retried job, a retried HTTP request).
- De-duplication is about **repeated data** (the same feedback appearing in two files).

InsightFlow uses de-duplication as one of its tools for idempotency.

## Why distributed systems need this

Anything involving a network can be **retried**:
- a client times out and re-sends,
- BullMQ re-delivers a stalled job,
- a user clicks "retry".

You usually can't tell "it failed" from "it succeeded, but the reply got lost". The robust answer: **make repeats harmless**.

> "Exactly-once delivery" isn't something queues can promise. What you build is **at-least-once delivery + idempotent processing ≈ exactly-once *effect***.

## The idempotency mechanisms in InsightFlow

| Layer | Mechanism | Code | Protects against |
|---|---|---|---|
| Queue enqueue | `jobId: job.id`; BullMQ ignores adds with an existing id | [ingestion.service.ts](../../apps/api/src/modules/ingestion/ingestion.service.ts) | Accidentally enqueueing the same job twice |
| Job start | `if (job.status === "COMPLETED") return;` | [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) | Re-running a job that already finished |
| Row insert | `UNIQUE(workspace_id, content_hash)` + `createMany({ skipDuplicates: true })` (`ON CONFLICT DO NOTHING`) | csv.processor.ts + [schema.prisma](../../packages/database/prisma/schema.prisma) | Duplicate rows from retries, re-uploads and overlapping files |
| Final status | `status = FAILED` / `COMPLETED` are plain assignments | worker.ts, csv.processor.ts | Repeated status updates |
| Logout | revoking an already-revoked family changes nothing; a missing cookie → 200 | [auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts) | Repeated logout calls |
| HTTP methods | GET, PATCH and DELETE are naturally idempotent | routes | Client retries |

## Content hashing as the de-duplication key

A **de-duplication key** is the value that decides "same or different". Here:

```ts
// apps/worker/src/services/normalize.ts
export function hashContent(content: string, externalId: string | null): string {
    const base =  content.toLowerCase();
    return createHash("sha256").update(externalId ? `${externalId}\n${base}` : base).digest("hex");
}
```

Choosing the key is a **product decision** disguised as a technical one:

| Key choice | Treats as duplicates | Risk |
|---|---|---|
| normalized content only (used when there's no external id) | every identical text | ❗ Different customers who both wrote "Great" → only one row kept |
| external id + content (used when an id is mapped) | the same record with the same text | An *edited* review with the same id becomes a second row |
| external id only | the same record, whatever the text | Edits update or replace the row (needs upsert logic) |
| content + customer + timestamp | the same person saying the same thing at the same time | Needs those columns mapped |

**Why the database enforces it:** an in-memory `Set` of hashes would only cover one file in one process. The unique index works across **every upload, every worker and every retry**, atomically.

## Where idempotency breaks today: counters

Data is idempotent, but the **counters** on `ingestion_jobs` are not:

```ts
const res = await prisma.feedback.createMany({ data: batch, skipDuplicates: true });
processed += res.count;            // counts rows inserted *in this attempt*
…
duplicateRows: valid - processed,  // "everything not inserted now was a duplicate"
```

**Worked example (🔍 reasoned from code):** a file with 1,200 valid rows, none seen before.

| Attempt | What happens | Counted |
|---|---|---|
| 1 | batches 1–2 insert 1,000 rows; batch 3 hits a database error → throw | nothing saved (the counters are written only on success) |
| 2 | batches 1–2 conflict on all 1,000 (they're **this job's own rows**) → 0 inserted; batch 3 inserts 200 | `processed = 200`, `duplicate = 1000` |
| **Truth** | | `processed = 1200`, `duplicate = 0` |

**Fixes:**
1. At completion, `processedRows = COUNT(*) FROM feedback WHERE ingestion_job_id = job.id`. Duplicates = `valid − that count`. This is idempotent no matter how many attempts ran.
2. Or count "conflicts with rows from **other** jobs" explicitly (e.g. `INSERT … RETURNING id` and compare).

The **general lesson:** side effects such as counters, emails and payments need their own idempotency. "The data insert is idempotent" isn't enough.

## Idempotency for HTTP POST (not implemented)

`POST .../ingestion/upload` isn't idempotent: a double-click or a client retry creates **two jobs**, two data sources and two stored files. The rows de-duplicate, but the second job reports everything as duplicates.

The standard pattern is an **`Idempotency-Key` header**:
1. The client generates a UUID per *logical* upload and sends `Idempotency-Key: <uuid>`.
2. The server stores `(key, workspace) → response` (with a unique constraint).
3. A repeated key returns the stored response instead of doing the work again.

## Common interview questions

1. *What does idempotent mean?* Repeating the operation has the same effect as doing it once.
2. *Why does a queue consumer need to be idempotent?* Queues deliver at least once (retries, stalled jobs).
3. *How do you de-duplicate rows?* A deterministic key (here a content hash), a unique constraint, and `INSERT … ON CONFLICT DO NOTHING`.
4. *Is `ON CONFLICT DO NOTHING` enough to make the job idempotent?* For the data, yes. Not for counters or other side effects; see the counter example.

## Advanced follow-ups

- *Design the Idempotency-Key storage.* A table `idempotency_keys(key, workspace_id, request_hash, response_json, created_at)` with `UNIQUE(workspace_id, key)`. Reject the same key with a different request body (409). Expire rows after 24 h.
- *How would you de-duplicate near-identical feedback?* Normalize more (Unicode NFC, punctuation), then fuzzy hashing (SimHash/MinHash) or embedding similarity with a threshold. Store clusters instead of dropping rows.
- *Exactly-once with Kafka?* Kafka offers transactional exactly-once *within Kafka*. Across external systems you're back to idempotent consumers.
