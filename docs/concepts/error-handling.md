# Error Handling

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`.

## Two kinds of errors

| Kind | Examples | What to do |
|---|---|---|
| **Expected (operational) errors**: the request is wrong, or the state forbids it | invalid email, wrong password, not a member, file too large, last owner | Return a precise status code and a machine-readable code |
| **Unexpected errors (bugs or infrastructure failures)** | null dereference, database down, constraint race, S3 bucket missing | Log everything, return a **generic** 500, never leak internals |

Good error handling makes the first kind **explicit** and the second kind **safe**.

## The building blocks in InsightFlow

### 1. `AppError`: an error that knows its HTTP meaning

```ts
// apps/api/src/utils/errors.ts (helper factories reformatted onto one line each)
export class AppError extends Error {
    constructor(
        public readonly statusCode: number,
        public readonly code: string,
        message: string,
    ){
        super(message);
        this.name = "AppError";
    }
}

export const notFound = (message = "Resource not found") => new AppError(404, "NOT_FOUND", message);
export const forbidden = (message = "You do not have permission to access this resource") => new AppError(403, "FORBIDDEN", message);
export const unauthorized = (message = "Authentication required") => new AppError(401, "UNAUTHORIZED", message);
```

Services throw these **without knowing about Express**: `throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists")`.

### 2. Express 5 forwards async errors automatically

In Express 4, an error thrown inside an `async` handler became an unhandled rejection unless you wrapped it. **Express 5 (5.3.0 here)** catches rejected promises from handlers and calls `next(err)`. So the code throws freely:

```ts
// ingestion.controller.ts
if(!req.file) throw new AppError(422, "NO_FILE", "A CSV file is required in the 'file' field");
```

Middleware uses the explicit style, `next(notFound(...)); return;`, which works in either version.

### 3. One central error handler

```ts
// apps/api/src/middleware/error-handler.ts (condensed: the original builds a typed `body: ApiError` before res.json)
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
    if(err instanceof AppError){
        res.status(err.statusCode).json({ success: false, message: err.message, error: {code: err.code} });
        return;
    }
    if(err instanceof MulterError){
        const tooLarge = err.code === "LIMIT_FILE_SIZE";
        res.status(tooLarge ? 413 : 422).json({
            success: false,
            message: tooLarge ? "File exceeds the 5 MB limit" : "Invalid upload",
            error: { code: tooLarge ? "FILE_TOO_LARGE" : "INVALID_UPLOAD" },
        });
        return;
    }
    console.error("UNHANDLED: ", err);
    logger.error({err}, "Unhandled error");
    res.status(500).json({ success: false, message: "Internal server error", error: {code: "INTERNAL_ERROR"} });
}
```

Express identifies error middleware by its **four parameters** `(err, req, res, next)`, and it must be registered **after** all routes.

### 4. 404 for unknown routes

`notFoundHandler` converts "no route matched" into `AppError(404, "NOT_FOUND", "Route GET /x not found")`, so even typos in URLs get the standard envelope (tested in [app.test.ts](../../apps/api/src/app.test.ts)).

### 5. Validation errors

[validate.ts](../../apps/api/src/middleware/validate.ts) turns Zod issues into `AppError(422, "VALIDATION_ERROR", "<message>; <message>")`. The messages are joined, but the **field paths aren't included**, so the client can't easily highlight the field at fault. (Improvement: return `issues: [{ path, message }]`.)

## Catalogue of error codes in use

| Code | Status | Raised in |
|---|---|---|
| `VALIDATION_ERROR` | 422 | validateBody |
| `UNAUTHORIZED` | 401 | authenticate, auth service |
| `FORBIDDEN` | 403 | requireRole, member rules |
| `NOT_FOUND` | 404 | membership, workspace/job lookups, unknown route |
| `EMAIL_TAKEN` | 409 | register |
| `ALREADY_MEMBER` | 409 | add member |
| `LAST OWNER` ⚠️ (contains a space) | 409 | change role, remove member |
| `NOT_RETRYABLE` | 409 | ingestion retry |
| `INVALID_FILE` | 422 | multer fileFilter |
| `NO_FILE` | 422 | ingestion controller |
| `INVALID_CSV`, `EMPTY_CSV` | 422 | preview |
| `INVALID_MAPPING`, `UNKNOWN_COLUMN` | 422 | upload |
| `FILE_TOO_LARGE` / `INVALID_UPLOAD` | 413 / 422 | MulterError mapping |
| `INTERNAL_ERROR` | 500 | everything else |

## Errors outside the request cycle

| Place | Behaviour |
|---|---|
| **Startup config** ([env.ts](../../apps/api/src/config/env.ts)) | Invalid env → print each issue (no values) → `process.exit(1)`. Fail fast. |
| **Worker job** ([csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts)) | Any throw → BullMQ records `failedReason` in Redis → retry with backoff → after the last attempt, the `failed` handler sets `FAILED` in PostgreSQL |
| **Worker `failed` handler** ([worker.ts](../../apps/worker/src/worker.ts)) | ⚠️ `async` listener without try/catch. 🔍 If its database update throws (e.g. the job row was deleted), the rejection is unhandled, and Node's default behaviour is to **terminate the process**. |
| **Row-level problems** | Not errors: a bad rating or date → `null`; empty content → counted in `failedRows` |

## Gaps and recommended improvements

| Gap | Effect | Recommended fix |
|---|---|---|
| Prisma errors aren't mapped | Unique-constraint races (P2002) → 500; an invalid UUID reaching the database → 500 (verified on `/members/:userId`) | Map `P2002` → 409, record-not-found (`P2025`) → 404, invalid input → 404/422 |
| `console.error` plus `logger.error` | Duplicate, unstructured output | Keep only `logger.error` |
| No request id in error logs or responses | Hard to correlate a user's report with a log line | Include the pino-http `req.id` in logs (and optionally in the error body) |
| The failure reason isn't saved for ingestion jobs | Users only see `FAILED` | Add a `failure_reason` column; set it in the `failed` handler |
| No process-level `unhandledRejection` logging | A crash leaves little context | Log and exit deliberately; let a supervisor restart |
| Inconsistent code format (`LAST OWNER`) | Clients must special-case it | Rename to `LAST_OWNER` (a breaking change for clients, so do it early) |

## Common interview questions

1. *How do you handle errors in your Express API?* Services throw a typed `AppError` with a status and code. Express 5 forwards async errors. One error middleware formats `AppError`s, maps upload errors, and turns everything else into a logged, generic 500.
2. *Why not return the real error message for 500s?* Stack traces and SQL can reveal internals useful to attackers. Log them server-side instead.
3. *Why machine-readable codes in addition to messages?* Clients branch on stable codes; messages can change or be translated.
4. *How are background job errors handled?* Retries with backoff, then a final FAILED status in the database, and a manual retry endpoint.

## Advanced follow-ups

- *Operational vs programmer errors?* Operational errors are expected and handled (bad input, timeouts). Programmer errors are bugs; the process may be in an unknown state, so the safest response can be to log and restart.
- *Where would you add retries for transient database errors in the API?* Usually you don't. Let the client retry idempotent requests. Inside the worker, BullMQ retries already provide it.
- *How would you surface partial failures (some rows bad) to users?* Store per-row error details (row number, reason) and expose a download or a paginated endpoint.
