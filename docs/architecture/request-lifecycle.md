# Request Lifecycle

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).

This page follows **one HTTP request** through the API, from the moment Express receives it to the JSON response. If you can explain this page from memory, you can answer most "walk me through your backend" questions.

## Key term: middleware

In Express, a **middleware** is a function `(req, res, next) => …` that runs in a chain. Each one can:

- read or modify `req` (for example, attach the logged-in user's id),
- end the request by sending a response,
- call `next()` to pass control on, or `next(err)` to jump straight to the error handler.

**Order matters**: middleware runs in the order it was registered.

## Stage 1: global middleware ([app.ts](../../apps/api/src/app.ts))

Every request passes through these, in this order. This is an annotated excerpt: the numbered comments are added, and the pino-http options are shortened.

```ts
app.use(helmet());                 // 1. security headers
app.use(cors());                   // 2. cross-origin rules (currently: allow all origins)
app.use(express.json());           // 3. parse JSON bodies into req.body
app.use(pinoHttp({ serializers: { /* id, method, url / statusCode only */ } })); // 4. request logging
app.use(cookieParser());           // 5. parse Cookie header into req.cookies

app.use("/api/v1/auth", authRouter);                    // 6a. auth routes
app.use("/api/v1/organizations", organizationsRouter);  // 6b. everything tenant-scoped
app.get("/api/v1/health", /* … */);                     // 6c. health check

app.use(notFoundHandler);          // 7. nothing matched → 404 AppError
app.use(errorHandler);             // 8. turns any error into the JSON error envelope
```

| Step | What it does | Why it's here |
|---|---|---|
| `helmet()` | Adds headers such as `X-Content-Type-Options: nosniff` and a strict `Content-Security-Policy` | Cheap protection against common browser attacks |
| `cors()` | Answers browser pre-flight requests and adds `Access-Control-Allow-Origin: *` | Allows a browser frontend on another origin. ⚠️ Fully open, with no `credentials` support yet. |
| `express.json()` | Parses `application/json` bodies (default limit 100 kB) | Controllers read `req.body` |
| `pinoHttp(...)` | Logs one line per request: id, method, URL, status, response time | Observability. ⚠️ It isn't given the configured `logger`, so it ignores the app's log level (it still logs during tests) and its redaction settings. |
| `cookieParser()` | Fills `req.cookies` | The refresh endpoints read `req.cookies.refresh_token` |
| `notFoundHandler` | Creates `AppError(404, "NOT_FOUND", "Route GET /x not found")` | Unknown routes get the same envelope as other errors |
| `errorHandler` | Must be registered **last**; Express recognizes it by its 4 parameters | One place that decides the error response format |

## Stage 2: router-level middleware (tenant-scoped routes)

[organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts) builds a chain per route. Example: creating a workspace.

```ts
organizationsRouter.use(authenticate);   // applies to EVERY route in this router

organizationsRouter.post(
  "/:id/workspaces",
  requireMembership,                   // is the caller a member of org :id?
  requireRole("OWNER", "ADMIN"),       // is their role allowed?
  validateBody(workspaceSchema),       // is the body valid? (Zod)
  workspacesController.create,         // do the work
);
```

What each step adds to `req` (the custom fields are typed in [types/express.d.ts](../../apps/api/src/types/express.d.ts)):

| Middleware | Reads | Writes on success | Fails with |
|---|---|---|---|
| [authenticate](../../apps/api/src/middleware/authenticate.ts) | `Authorization: Bearer …` header | `req.userId` (from the JWT `sub` claim) | 401 `UNAUTHORIZED` |
| [requireMembership](../../apps/api/src/middleware/organization-access.ts) | `req.params.id`, `req.userId` | `req.organizationId`, `req.memberRole` | 404 `NOT_FOUND` (malformed id, or not a member) |
| [requireRole(...)](../../apps/api/src/middleware/require-role.ts) | `req.memberRole` | nothing | 403 `FORBIDDEN` |
| [validateBody(schema)](../../apps/api/src/middleware/validate.ts) | `req.body` | **replaces** `req.body` with the parsed, cleaned value (trimmed strings, lower-cased email) | 422 `VALIDATION_ERROR` |
| [csvUpload](../../apps/api/src/middleware/upload.ts) (upload routes only) | multipart body | `req.file` (an in-memory Buffer), text fields in `req.body` | 422 `INVALID_FILE`, 413 `FILE_TOO_LARGE` |

**Why the order is authenticate → membership → role → validate/upload:** each check is cheaper than the next and needs information the previous one produced. On the upload routes, `requireRole` runs **before** `csvUpload`, so an unauthorized user's file is never read into memory.

## Stage 3: controller → service → repository

```mermaid
sequenceDiagram
    autonumber
    participant E as Express
    participant MW as Middleware chain
    participant Ctl as workspacesController.create
    participant Svc as workspacesService.create
    participant Repo as workspacesRepository.create
    participant DB as PostgreSQL

    E->>MW: POST /api/v1/organizations/:id/workspaces
    MW->>MW: authenticate → requireMembership → requireRole → validateBody
    MW->>Ctl: next()
    Ctl->>Svc: create(req.organizationId, req.body)
    Svc->>Repo: create({ organizationId, name, description })
    Repo->>DB: INSERT INTO workspaces ...
    DB-->>Repo: row
    Repo-->>Svc: Workspace
    Svc-->>Ctl: toPublic(workspace)
    Ctl-->>E: 201 { success: true, message: "Workspace created", data }
```

| Layer | Knows about HTTP? | Knows about Prisma? | Example |
|---|---|---|---|
| Controller | Yes: `req`, `res`, status codes | No | [workspaces.controller.ts](../../apps/api/src/modules/workspaces/workspaces.controller.ts) |
| Service | No. Takes plain values, throws `AppError` | No (except the ingestion service, which opens a transaction) | [workspaces.service.ts](../../apps/api/src/modules/workspaces/workspaces.service.ts) |
| Repository | No | Yes, Prisma only | [workspaces.repository.ts](../../apps/api/src/modules/workspaces/workspaces.repository.ts) |

**Why separate layers?** Business rules ("an organization must keep one owner") live in services, where they can be read and changed without touching HTTP or SQL details. Swapping how data is stored only touches repositories.

## Worked example: a CSV upload request

`POST /api/v1/organizations/{orgId}/workspaces/{wsId}/ingestion/upload` with a multipart body containing `file` and `mapping`:

1. **helmet, cors, express.json:** `express.json` skips the body because its content type is `multipart/form-data`, not JSON.
2. **pinoHttp** starts timing the request. **cookieParser** runs; no cookie is needed here.
3. The router matches `/api/v1/organizations`, and **authenticate** verifies the JWT and sets `req.userId`.
4. **requireMembership** checks that `orgId` is a UUID, then looks up `organization_members` for `(userId, orgId)` and sets `req.organizationId` and `req.memberRole`.
5. **requireRole("OWNER", "ADMIN", "MEMBER")** rejects VIEWERs with 403.
6. **csvUpload** (multer) streams the file into memory. It rejects files over 5 MB (413) or anything not named `*.csv` with an accepted MIME type (422). It puts the text field `mapping` into `req.body.mapping`.
7. **ingestionController.upload** calls `workspacesService.get(wsId, orgId)`. That throws 404 if the workspace isn't in this organization: the tenant check for the second URL id.
8. **ingestionService.upload** parses and validates the mapping, uploads to S3, writes `data_sources` and `ingestion_jobs` in one transaction, and enqueues the BullMQ job.
9. The controller responds **202** `{ jobId, status: "PENDING" }`. pinoHttp logs status and duration.

Note the order in steps 6–7: the file is buffered **before** the workspace id is checked. A member of org A can send a 5 MB file to a wrong workspace id and still get 404. That costs memory, but leaks nothing.

## Stage 4: the error path

Express 5 (this repo uses **5.3.0**) has a feature Express 4 lacked. If an `async` route handler **throws**, or returns a rejected promise, Express automatically calls `next(err)`. So the controllers don't need `try/catch`:

```ts
// ingestion.controller.ts
async preview(req: Request, res: Response): Promise<void> {
  await workspacesService.get(String(req.params["workspaceId"]), req.organizationId!); // may throw 404
  if (!req.file) throw new AppError(422, "NO_FILE", "A CSV file is required in the 'file' field");
  …
}
```

```mermaid
flowchart TD
    err["Error thrown anywhere<br/>(middleware, controller, service, Prisma)"] --> eh{"errorHandler"}
    eh -- "instanceof AppError" --> a["status = err.statusCode<br/>{ success:false, message, error:{ code } }"]
    eh -- "instanceof MulterError" --> m["413 FILE_TOO_LARGE<br/>or 422 INVALID_UPLOAD"]
    eh -- "anything else" --> u["log it (console.error + logger.error)<br/>500 INTERNAL_ERROR, generic message"]
```

Unknown errors are logged but **never echoed back to the client**. The client only sees `"Internal server error"`, so stack traces and SQL details stay private. See [concepts/error-handling.md](../concepts/error-handling.md).

## Response envelope

Every JSON response has the same outer shape, defined in [packages/shared/src/index.ts](../../packages/shared/src/index.ts):

```jsonc
// success
{ "success": true,  "message": "Ingestion jobs retrieved", "data": [ /* … */ ], "meta": { "page": 1, "limit": 20, "total": 2 } }
// error
{ "success": false, "message": "Organization not found", "error": { "code": "NOT_FOUND" } }
```

## Status codes used by this API

| Code | When | Example |
|---|---|---|
| 200 | Successful read or update | `GET /organizations` |
| 201 | Resource created | register, create org, add member, create workspace |
| 202 | Accepted, work happens later | CSV upload, job retry |
| 401 | Missing or invalid credentials | no Bearer token; bad or reused refresh token |
| 403 | Authenticated member, but role not allowed | VIEWER creating a workspace |
| 404 | Not found, **or not yours** (tenant isolation) | another tenant's organization id |
| 409 | Conflict with current state | email taken, already a member, last owner, retrying a non-failed job |
| 413 | Upload too large | CSV over 5 MB |
| 422 | Input is well-formed but invalid | Zod validation, bad mapping, non-CSV file, empty CSV |
| 500 | Unexpected error | ⚠️ also returned today for a malformed `:userId` on member PATCH/DELETE (a bug, verified) |

## Known gaps in the lifecycle

- `pinoHttp()` doesn't receive the app `logger` ([app.ts:23-30](../../apps/api/src/app.ts#L23-L30)). The logger's redaction list also has a typo, `req.headers.cokkie` ([logger.ts:6](../../apps/api/src/config/logger.ts#L6)).
- CORS allows every origin and no credentials. That has to change before a browser frontend can send the refresh cookie.
- There's no rate limiting anywhere in the chain.
- Only request **bodies** have a reusable validator. Path params and query strings are checked by hand (`isUuid`, `Number(req.query.page) || 1`).
- The error handler doesn't map Prisma errors. A unique-constraint race (P2002) or an invalid UUID reaching the database becomes a 500.
