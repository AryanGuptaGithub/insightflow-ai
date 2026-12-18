# REST API Design (as used in InsightFlow AI)

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`.

## What REST means in practice

**REST** is a style for HTTP APIs:
- Things are **resources** with URLs (`/organizations/123`).
- You act on them with **HTTP methods** (GET, POST, PATCH, DELETE).
- **Status codes** describe the outcome.
- The server keeps **no session state** between requests; each request carries its own credentials (here, a Bearer token).

## Resources and URL design in this project

```
/api/v1/auth/{register|login|refresh|logout|me}
/api/v1/organizations
/api/v1/organizations/:id
/api/v1/organizations/:id/members
/api/v1/organizations/:id/members/:userId
/api/v1/organizations/:id/workspaces
/api/v1/organizations/:id/workspaces/:workspaceId
/api/v1/organizations/:id/workspaces/:workspaceId/ingestion
/api/v1/organizations/:id/workspaces/:workspaceId/ingestion/preview
/api/v1/organizations/:id/workspaces/:workspaceId/ingestion/upload
/api/v1/organizations/:id/workspaces/:workspaceId/ingestion/:jobId
/api/v1/organizations/:id/workspaces/:workspaceId/ingestion/:jobId/retry
```

Design choices you can explain:

- **Nesting mirrors ownership.** A workspace belongs to an organization, and a job belongs to a workspace. The URL carries the full chain, so middleware can check each level (membership for `:id`, then `:workspaceId` filtered by `:id`).
- **Versioning in the path (`/api/v1`).** Breaking changes can ship as `/v2` while old clients keep working.
- **Nouns for resources, plus a few action sub-resources.** `.../ingestion/preview`, `.../upload` and `.../:jobId/retry` are *actions*, not things. That's a pragmatic and common deviation: "retry" isn't naturally a CRUD operation. The pure-REST alternative would be `POST .../ingestion` (create job) and `PATCH .../:jobId { status: "PENDING" }`, which is harder to read.
- **`auth` isn't nested** because it isn't tenant-scoped.

## HTTP methods and their properties

| Method | Meaning | Safe (no side effects)? | Idempotent (repeat = same result)? | Used here for |
|---|---|---|---|---|
| GET | read | ✅ | ✅ | lists, get by id, `/me`, health |
| POST | create / perform action | ❌ | ❌ | register, login, create org/workspace, add member, upload, retry, refresh |
| PATCH | partial update | ❌ | usually ✅ | change role, rename workspace |
| DELETE | remove | ❌ | ✅ (the second call → 404, but the state is the same) | remove member, delete workspace |

**Idempotency matters for retries.** A client or proxy can safely retry a timed-out GET or DELETE. Retrying a POST upload creates a **second job**. Row-level de-duplication protects the data, but not the bookkeeping. An `Idempotency-Key` header is the standard fix; it isn't implemented. See [idempotency-and-deduplication.md](idempotency-and-deduplication.md).

## Status codes: choosing the right one

| Code | Meaning | Example in this API | Why this code |
|---|---|---|---|
| 200 OK | success with body | GET lists | — |
| 201 Created | a new resource exists | create org/workspace, register, add member | Tells the client something was created |
| **202 Accepted** | accepted, processing later | CSV upload, retry | The job exists, but the work hasn't been done yet |
| 401 Unauthorized | not authenticated | missing or expired token | Despite the name, it means "who are you?" |
| 403 Forbidden | authenticated, not allowed | VIEWER creating a workspace | The caller is a member, so revealing the resource is fine |
| **404 Not Found** | doesn't exist, **or isn't yours** | another tenant's organization | Hides existence across tenants |
| 409 Conflict | conflicts with current state | email taken, already a member, last owner, retrying a non-FAILED job | The request is valid, but the state forbids it |
| 413 Payload Too Large | body too big | CSV over 5 MB | Standard code for size limits |
| **422 Unprocessable Content** | well-formed but invalid | Zod failures, bad mapping, empty CSV | Syntactically fine, semantically wrong. (Some APIs use 400 for everything; this one never uses 400.) |
| 500 Internal Server Error | bug or unexpected failure | anything unmapped | Generic message, details only in logs |

## A consistent response envelope

Defined once in [packages/shared/src/index.ts](../../packages/shared/src/index.ts) (condensed onto single lines):

```ts
export interface ApiSuccess<T>{ success: true; message: string; data: T; meta?: { page: number; limit: number; total: number; }; }
export interface ApiError{ success: false; message: string; error: { code: string; }; }
```

Benefits:
- The frontend handles every response the same way.
- `error.code` is **machine-readable** (`EMAIL_TAKEN`, `UNKNOWN_COLUMN`), while `message` is for humans. Clients should branch on the code, never on the message.

Trade-off: the HTTP status already says success or failure, so `success: true/false` is redundant. It's a convenience many teams choose.

## Output shaping (DTOs)

Never return database rows directly. Each service maps rows to a **public shape**:

| Function | Hides |
|---|---|
| `toPublicUser` ([auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts)) | `passwordHash`, timestamps |
| `toPublic` ([workspaces.service.ts](../../apps/api/src/modules/workspaces/workspaces.service.ts)) | nothing sensitive, but keeps the contract stable |
| `toPublicJob` ([ingestion.service.ts](../../apps/api/src/modules/ingestion/ingestion.service.ts)) | `fileKey`, `mapping`, `createdById`, `dataSourceId` |

Tests assert the hiding: "creates an account … without the hash", "gets one job and hides internal fields".

## Pagination

`GET .../ingestion?page=2&limit=20`:

```ts
// ingestion.controller.ts
const page = Math.max(1, Number(req.query["page"]) || 1);
const limit = Math.min(50, Math.max(1, Number(req.query["limit"]) || 20));
```

- **Offset pagination** (`skip = (page-1) * limit`, `take = limit`), plus `meta: { page, limit, total }`.
- `limit` is **capped at 50**, so a client can't request a million rows.
- Invalid input falls back to defaults instead of erroring (lenient).
- The data query and the count run in one `prisma.$transaction([...])` call.

Trade-off: offset pagination gets slow at deep pages and can skip or repeat items when new rows arrive. **Cursor pagination** (`?after=<createdAt,id>`) fixes both; the index on `(workspace_id, created_at)` would support it.

## Validation at the boundary

| Input | How it's validated |
|---|---|
| JSON body | `validateBody(zodSchema)` middleware ([validate.ts](../../apps/api/src/middleware/validate.ts)) → 422 `VALIDATION_ERROR` with the joined messages |
| Multipart file | multer limits + `fileFilter` ([upload.ts](../../apps/api/src/middleware/upload.ts)) |
| Multipart text field (`mapping`) | `JSON.parse` + `columnMappingSchema` in the service |
| Path ids | regex checks (`isUuid`, local `UUID` constants) → 404. ⚠️ **Missing** for `:userId` on member routes (→ 500, verified). |
| Query params | ad hoc `Number(...)` with clamping |

## Gaps worth knowing

- No **OpenAPI/Swagger** spec. The API contract lives only in code and tests.
- No reusable validator for params or query.
- Inconsistent strings: "retrived", "Workspace updated" on GET, error code `"LAST OWNER"` with a space.
- No rate limiting (would be 429 Too Many Requests).
- No `Location` header on 201 responses (optional, but RESTful).
- No read endpoint for ingested **feedback** yet.

## Common interview questions

1. *Why 202 for upload?* Processing is asynchronous. 202 means "accepted, not done"; the client polls the job.
2. *404 or 403 for another tenant's resource?* 404, so existence isn't revealed. 403 is used when the caller *is* a member but lacks the role.
3. *422 vs 400?* 400: the request is malformed (bad JSON syntax). 422: it parses, but the content is invalid. This API uses 422 for validation.
4. *How do you version an API?* A URL prefix (used here), a header, or a media type. A URL prefix is the most visible and easy to route.
5. *Why a response envelope?* Uniform client handling, and stable machine-readable error codes.

## Advanced follow-ups

- *Is `POST /:jobId/retry` RESTful?* It's an RPC-style action on a resource; acceptable and common. The alternative is modelling retries as resources (`POST /:jobId/attempts`).
- *How would you make upload safe to retry from the client?* An `Idempotency-Key` header stored with the job; a repeated key returns the original 202 response.
- *How would you document the API?* Generate OpenAPI from the Zod schemas (e.g. zod-to-openapi) so the docs can't drift from validation.
