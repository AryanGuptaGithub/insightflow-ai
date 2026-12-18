# Revision Checklist

> Part of the [InsightFlow AI Engineering Handbook](README.md).
>
> Tick an item **only when you can do it without notes**: explain it out loud in your own words, and answer the follow-up next to it. "I've read it" doesn't count. Re-check items after a few days; understanding fades.

## How to use

1. Work through one section per session.
2. For each item: close the docs, explain aloud (or write 3–5 sentences), then check yourself against the linked doc.
3. Tick `[x]` only if your explanation was correct **and** you handled the follow-up.
4. Use the log at the bottom to track revisits.

---

## 1. The big picture
- [ ] Give the 30-second introduction without reading it. → [my-project-explanation.md](my-project-explanation.md)
- [ ] Draw the system diagram: API, worker, PostgreSQL, Redis, MinIO and the arrows between them. → [system-overview.md](../architecture/system-overview.md)
- [ ] Explain why the API and worker never call each other directly (claim check).
- [ ] State precisely what is **not** built yet (frontend, AI, pgvector, RLS, deployment).
- [ ] Follow-up: *"What's the source of truth for job status, and why not Redis?"*

## 2. Monorepo and tooling
- [ ] Name every package and what it contains. → [monorepo-architecture.md](../architecture/monorepo-architecture.md)
- [ ] Explain `workspace:*` and why packages point `main` at `src/index.ts`.
- [ ] Explain the difference between `tsx` and `tsc --noEmit`.
- [ ] Explain why relative imports have no `.js` extension here (CommonJS).
- [ ] Follow-up: *"How would you produce a production build?"*

## 3. Request lifecycle
- [ ] List the global middleware in order and say why the order matters. → [request-lifecycle.md](../architecture/request-lifecycle.md)
- [ ] Trace an upload request through every middleware and layer.
- [ ] Explain how Express 5 handles errors thrown in async handlers.
- [ ] Explain when the API returns 401, 403, 404, 409, 413 and 422.
- [ ] Follow-up: *"Why does a malformed `:userId` return 500?"*

## 4. Database
- [ ] Draw the ER diagram from memory (8 tables). → [database-design.md](../architecture/database-design.md)
- [ ] Explain each index and the query it serves.
- [ ] Explain the cascade rules, and what happens when a workspace is deleted.
- [ ] Explain why `feedback` stores `workspace_id` directly.
- [ ] Follow-up: *"Why UUID primary keys, and where are they generated?"*

## 5. Authentication
- [ ] Explain Argon2id and why password hashing must be slow. → [02-authentication.md](../implementation/02-authentication.md)
- [ ] Decode a JWT's structure and say what's signed vs readable. → [jwt-and-refresh-tokens.md](../concepts/jwt-and-refresh-tokens.md)
- [ ] Explain rotation, families and reuse detection, using the sequence diagram.
- [ ] Explain every cookie flag (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path`, `Max-Age`).
- [ ] Explain why SHA-256 is enough for refresh tokens.
- [ ] Follow-up: *"How do you revoke an access token immediately?"*
- [ ] Follow-up: *"What's the concurrent-refresh race, and how would you fix it?"*

## 6. Multi-tenancy
- [ ] Explain the shared-schema model and its risk. → [multi-tenant-architecture.md](../concepts/multi-tenant-architecture.md)
- [ ] Recite the permission matrix (who can do what). → [03-multi-tenancy.md](../implementation/03-multi-tenancy.md)
- [ ] Explain how `requireMembership` produces the tenant context.
- [ ] Explain the IDOR defence for nested resources, and the test that proves it.
- [ ] Explain the last-owner rule and its race condition.
- [ ] Follow-up: *"Explain ADR 0001 and how RLS would be added."*

## 7. Workspaces
- [ ] Explain `getOrThrow` and why `findFirst({ id, organizationId })` matters. → [04-workspaces.md](../implementation/04-workspaces.md)
- [ ] Follow-up: *"What happens to running jobs and files when a workspace is deleted?"*

## 8. CSV ingestion
- [ ] Explain the preview → mapping → upload flow. → [05-csv-ingestion.md](../implementation/05-csv-ingestion.md)
- [ ] List every validation step on upload, with its error code.
- [ ] Draw the job status state diagram.
- [ ] Explain why retry uses a different BullMQ job id.
- [ ] Walk through the A/B/C failure matrix and what each failure leaves behind. → [technical-deep-dives.md §3](technical-deep-dives.md#3-ingestion-reliability-the-failure-matrix)
- [ ] Follow-up: *"How would you support 1 GB files?"*

## 9. Background jobs
- [ ] Explain at-least-once delivery and why the processor must be idempotent. → [06-background-jobs.md](../implementation/06-background-jobs.md)
- [ ] State the retry timing (3 attempts; 5 s, 10 s) and how exponential backoff is computed. → [redis-and-bullmq.md](../concepts/redis-and-bullmq.md)
- [ ] Explain why the `failed` handler checks `attemptsMade >= attempts`.
- [ ] Explain stalled jobs and the lock.
- [ ] Explain graceful shutdown.
- [ ] Follow-up: *"How can a deleted workspace crash the worker?"*

## 10. Normalization and de-duplication
- [ ] Explain each normalization rule, with an example. → [07-data-normalization.md](../implementation/07-data-normalization.md)
- [ ] Explain the content-hash formula and why the `\n` separator is safe.
- [ ] Explain the de-duplication key trade-off ("Great" from many customers).
- [ ] Explain the duplicate-counter bug with numbers, and the fix. → [idempotency-and-deduplication.md](../concepts/idempotency-and-deduplication.md)
- [ ] Follow-up: *"Why do de-duplication in the database instead of in memory?"*

## 11. Transactions and concurrency
- [ ] Explain ACID in plain words. → [database-transactions.md](../concepts/database-transactions.md)
- [ ] Name the three transaction styles used in the code.
- [ ] Explain the dual-write problem and the transactional outbox.
- [ ] Name two check-then-act races in the code and fix each.
- [ ] Follow-up: *"What's Postgres's default isolation level, and what does it allow?"*

## 12. Error handling
- [ ] Explain `AppError`, the central handler, and the envelope. → [error-handling.md](../concepts/error-handling.md)
- [ ] Explain why 500 responses are generic.
- [ ] Follow-up: *"Which errors currently become 500 but shouldn't?"*

## 13. TypeScript and Node.js
- [ ] Explain the event loop and why CSV parsing lives in the worker. → [typescript-and-nodejs.md](../concepts/typescript-and-nodejs.md)
- [ ] Explain `unknown` vs `any`, and the risks of `!` and `as` in this code.
- [ ] Explain how Zod gives you both runtime validation and static types.
- [ ] Follow-up: *"What happens to an unhandled promise rejection in Node?"*

## 14. Testing
- [ ] Describe the test setup (Vitest, Supertest, real test database, mocks). → [01-project-foundation.md](../implementation/01-project-foundation.md)
- [ ] Explain why `fileParallelism: false`.
- [ ] Name what's untested and why it matters.
- [ ] Follow-up: *"How would you test the worker's retry behaviour?"*

## 15. Honesty and limitations
- [ ] List the three critical limitations and their fixes from memory. → [things-i-need-to-improve.md](things-i-need-to-improve.md)
- [ ] Deliver the "what would you do differently?" answer naturally.

---

## Revision log

| Date | Sections revisited | Still shaky on | Next action |
|---|---|---|---|
| | | | |
| | | | |
| | | | |
