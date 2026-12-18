# InsightFlow AI Engineering Handbook

This handbook explains **how InsightFlow AI is actually built**: every major implementation, the concepts behind it, and its known limitations. It serves two readers:

1. **The developer (you):** to understand, revise and confidently explain the project, including in senior software-engineering interviews.
2. **An AI assistant or a new engineer continuing development:** to get an accurate picture of the code before changing it.

> **Verified against commit `3e005e9` (2026-12-18).** Every claim was checked against the source code, by running the test suite, or with small probes. When code and documentation disagree, **trust the code**, then fix the doc.

---

## Status at a glance

| Stage | What it covers | Status |
|---|---|---|
| Phase 1: Foundation | Monorepo, Docker services, env validation, logging, errors, tests, auth, organizations, roles, workspaces | ✅ Done and tested. Exceptions: pgvector extension ❌, Row-Level Security ❌ (deferred, [ADR 0001](../adr/0001-defer-rls.md)), organization update/delete ❌ |
| Phase 2: CSV ingestion | Preview, mapping, upload to MinIO, BullMQ worker, normalization, de-duplication, job list/get/retry, duplicate counts | 🟡 Happy path done and API-tested. **Hardening gaps:** worker untested, counter bug after retries, stuck-PENDING risk, worker crash risk, no failure reason |
| Phase 3: Multi-provider AI | Provider interface, Zod result schemas, fake provider, pipeline tests | ❌ Not started (`packages/ai` is empty). Plan in [handover-audit.md §11](../handover-audit.md#11-phase-3-plan-aiprovider-zod-schemas-fake-provider-pipeline-tests) |
| Phase 4: Intelligence engine | Insights, recurring issues, vector search | ❌ Not started |
| Phase 5: Frontend + AI assistant | Next.js app | ❌ Not started (no `apps/web`) |
| Phase 6: Testing + production | RLS, deployment, hardening | ❌ Not started |

**Markers used throughout:**
- ✅ implemented and verified (tests or execution)
- 🟡 implemented with gaps or untested
- ❌ not implemented
- 🔍 reasoned from reading the code, not reproduced
- 💡 recommendation, not implemented
- ✏️ DRAFT wording for you to personalize

---

## Map of the handbook

### Architecture: how the system fits together
| Doc | Read it to understand |
|---|---|
| [system-overview.md](../architecture/system-overview.md) | Components, how they communicate, the main data flows |
| [monorepo-architecture.md](../architecture/monorepo-architecture.md) | Packages, dependencies, TypeScript/CommonJS conventions, scripts, env loading |
| [request-lifecycle.md](../architecture/request-lifecycle.md) | One HTTP request from start to finish, including errors |
| [database-design.md](../architecture/database-design.md) | Tables, relationships, indexes, cascades, migrations |

### Implementation: each feature in depth
Each follows the same 16-part structure: problem → concepts → how it works → files → flow → code → decisions → alternatives → failures → security → testing → interview questions → a spoken explanation.

| # | Doc | Status |
|---|---|---|
| 01 | [Project foundation](../implementation/01-project-foundation.md) | ✅ |
| 02 | [Authentication](../implementation/02-authentication.md) | ✅ |
| 03 | [Multi-tenancy](../implementation/03-multi-tenancy.md) | ✅ (RLS deferred) |
| 04 | [Workspaces](../implementation/04-workspaces.md) | ✅ |
| 05 | [CSV ingestion (API)](../implementation/05-csv-ingestion.md) | 🟡 |
| 06 | [Background jobs (worker)](../implementation/06-background-jobs.md) | 🟡 untested |
| 07 | [Data normalization and de-duplication](../implementation/07-data-normalization.md) | ✅ functions / 🟡 counters |

### Concepts: the fundamentals behind the code
[TypeScript & Node.js](../concepts/typescript-and-nodejs.md) · [REST API design](../concepts/rest-api-design.md) · [JWT & refresh tokens](../concepts/jwt-and-refresh-tokens.md) · [Database transactions](../concepts/database-transactions.md) · [Redis & BullMQ](../concepts/redis-and-bullmq.md) · [Idempotency & de-duplication](../concepts/idempotency-and-deduplication.md) · [Multi-tenant architecture](../concepts/multi-tenant-architecture.md) · [Error handling](../concepts/error-handling.md)

### Interview preparation
| Doc | Use it for |
|---|---|
| [my-project-explanation.md](my-project-explanation.md) | 30-second intro, 2-minute explanation, a whiteboard walkthrough, what *not* to claim |
| [interview-questions.md](interview-questions.md) | 50 questions with model answers + senior follow-ups |
| [technical-deep-dives.md](technical-deep-dives.md) | 10-minute answers on the hardest topics |
| [things-i-need-to-improve.md](things-i-need-to-improve.md) | An honest list of limitations and knowledge gaps |
| [revision-checklist.md](revision-checklist.md) | Tracking what you can really explain |

### Project records
[Handover audit](../handover-audit.md) (full repository audit) · [Progress tracker](../progress.md) · [ADR 0001: defer RLS](../adr/0001-defer-rls.md) · [Root README](../../README.md) (setup)

---

## Recommended study order

Start from the big picture, then follow a request's path through the system.

| Step | Read | Goal |
|---|---|---|
| 1 | [system-overview](../architecture/system-overview.md) → [my-project-explanation](my-project-explanation.md) (30-second and 2-minute versions) | Say what the project is and isn't |
| 2 | [monorepo-architecture](../architecture/monorepo-architecture.md) → [01 foundation](../implementation/01-project-foundation.md) → [TypeScript & Node](../concepts/typescript-and-nodejs.md) | Understand how the code is organized and runs |
| 3 | [request-lifecycle](../architecture/request-lifecycle.md) → [REST API design](../concepts/rest-api-design.md) → [error handling](../concepts/error-handling.md) | Trace any request |
| 4 | [02 authentication](../implementation/02-authentication.md) → [JWT concept](../concepts/jwt-and-refresh-tokens.md) | Interviewers' favourite topic |
| 5 | [database-design](../architecture/database-design.md) → [03 multi-tenancy](../implementation/03-multi-tenancy.md) → [04 workspaces](../implementation/04-workspaces.md) → [multi-tenant concept](../concepts/multi-tenant-architecture.md) | Data model and isolation |
| 6 | [05 ingestion](../implementation/05-csv-ingestion.md) → [06 background jobs](../implementation/06-background-jobs.md) → [07 normalization](../implementation/07-data-normalization.md) | The most technically rich part |
| 7 | [transactions](../concepts/database-transactions.md) → [Redis & BullMQ](../concepts/redis-and-bullmq.md) → [idempotency](../concepts/idempotency-and-deduplication.md) | The theory behind step 6 |
| 8 | [technical-deep-dives](technical-deep-dives.md) → [things-i-need-to-improve](things-i-need-to-improve.md) | Senior-level depth and honesty |
| 9 | [interview-questions](interview-questions.md) + [revision-checklist](revision-checklist.md), repeated | Practice until fluent |

## How to use this for interview preparation

1. **Read with the code open.** Every doc links to real files. Open them side by side; the goal is to recognize the code, not memorize prose.
2. **Teach it back.** After each implementation doc, close it and explain the feature aloud in 2 minutes. Then compare with section 16 of that doc.
3. **Draw it.** Re-draw the system diagram, the ER diagram, the refresh-token sequence and the job state machine from memory.
4. **Practise questions out loud.** Cover the answers in [interview-questions.md](interview-questions.md). Start with ★, then ★★★.
5. **Rehearse the limitations.** Being precise about what's missing (and how you'd fix it) builds credibility. Use [things-i-need-to-improve.md](things-i-need-to-improve.md).
6. **Personalize the drafts.** The ✏️ wording only states facts the repository supports. Add your own reasons and experiences; never adopt ones that aren't yours.
7. **Track honestly.** Tick the [revision checklist](revision-checklist.md) only when you can explain without notes.

## For an AI assistant continuing development

Read in this order: [handover-audit.md](../handover-audit.md) → [system-overview](../architecture/system-overview.md) → [monorepo-architecture](../architecture/monorepo-architecture.md) (conventions) → the implementation doc for the area you'll change → [things-i-need-to-improve](things-i-need-to-improve.md).

Conventions to keep:
- CommonJS packages with extensionless relative imports; `main: src/index.ts`.
- Zod schemas in `packages/shared`.
- The routes → controller → service → repository layering.
- The `{ success, message, data | error:{ code } }` envelope.
- 404 for cross-tenant access.
- HTTP-level tests against the test database.
- Conventional commit messages.

## Keeping the handbook accurate

- When code changes, update the matching implementation doc and its status marker, and bump the "verified against commit" note.
- Never upgrade a 🔍 to ✅ without a test or reproduction.
- Keep secrets out: reference environment variable **names** only, never values.
