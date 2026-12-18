# 01: Project Foundation

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** ✅ Implemented and tested (health and 404 tests). 🟡 Gaps: request logger not wired to the app logger, health check doesn't check dependencies, no build/CI/lint.

## 1. What problem does this feature solve?

Before any feature can be built, a backend needs a **skeleton** that every later feature relies on:

- a repository layout for several deployable programs,
- local copies of the infrastructure (database, Redis, file storage),
- configuration that fails loudly when something is missing,
- logs that can be searched,
- one consistent way to report errors,
- a test setup.

"Project foundation" is that skeleton.

## 2. Why is this feature needed?

Without it, each feature invents its own conventions. Errors come back in different shapes, a missing environment variable shows up as a confusing crash deep inside a request, and tests can't start the app without opening a network port. A consistent foundation makes every later feature cheaper and easier to explain.

## 3. Fundamental concepts (beginner level)

- **Environment variables** are key/value settings supplied by the operating system or a `.env` file (e.g. `DATABASE_URL`). They keep secrets and machine-specific values **out of the code**.
- **Fail fast:** check the configuration once at startup, and refuse to start if it's wrong. Finding out at 3 a.m. when the first request touches a missing setting is much worse.
- **Structured logging:** a log line is a JSON object (`{"level":30,"msg":"request completed","res":{"statusCode":200}}`) instead of free text, so log tools can filter by field.
- **Health check:** a cheap endpoint (`GET /health`) that load balancers or uptime monitors call to ask "are you alive?".
- **Centralized error handling:** one function turns *any* error into an HTTP response, so the format is the same everywhere and internal details never leak.
- **App/server split:** `app.ts` *builds* the Express application, and `server.ts` *starts listening* on a port. Tests import `app` and send requests to it in memory, with no real port involved.
- **Docker Compose:** a YAML file describing the local infrastructure containers, started with one command.

## 4. How it works in InsightFlow AI

- **Monorepo:** pnpm workspaces (`apps/*`, `packages/*`) and a shared TypeScript base config. See [monorepo-architecture.md](../architecture/monorepo-architecture.md).
- **Infrastructure:** [docker-compose.yml](../../docker-compose.yml) starts PostgreSQL (pgvector image), Redis and MinIO, with named volumes so data survives restarts. PostgreSQL and Redis have health checks.
- **Config:** [env.ts](../../apps/api/src/config/env.ts) validates `process.env` with a Zod schema the moment it's imported. On failure it prints each problem and calls `process.exit(1)`.
- **Logging:** [logger.ts](../../apps/api/src/config/logger.ts) builds a pino logger: silent in tests, `info` in production, `debug` plus pretty printing in development. `pino-http` logs every request.
- **Errors:** an `AppError` class plus one `errorHandler` middleware. See [error-handling concept](../concepts/error-handling.md).
- **Response types:** `ApiSuccess<T>` and `ApiError` in `packages/shared`.
- **Tests:** Vitest and Supertest. `vitest.config.mts` injects a test environment.

## 5. Actual source file paths

| File | Role |
|---|---|
| [package.json](../../package.json), [pnpm-workspace.yaml](../../pnpm-workspace.yaml) | Root scripts, workspace definition, approved native builds |
| [packages/config/tsconfig.base.json](../../packages/config/tsconfig.base.json) | Shared compiler options |
| [docker-compose.yml](../../docker-compose.yml) | PostgreSQL, Redis, MinIO |
| [.env.example](../../.env.example) | List of required variables (placeholders only) |
| [apps/api/src/config/env.ts](../../apps/api/src/config/env.ts) | Zod environment validation |
| [apps/api/src/config/logger.ts](../../apps/api/src/config/logger.ts) | pino logger |
| [apps/api/src/app.ts](../../apps/api/src/app.ts) | Middleware and route wiring |
| [apps/api/src/server.ts](../../apps/api/src/server.ts) | `app.listen` |
| [apps/api/src/utils/errors.ts](../../apps/api/src/utils/errors.ts) | `AppError` and helper factories |
| [apps/api/src/middleware/error-handler.ts](../../apps/api/src/middleware/error-handler.ts) | `notFoundHandler`, `errorHandler` |
| [packages/shared/src/index.ts](../../packages/shared/src/index.ts) | `ApiSuccess`, `ApiError`, `ApiResponse` |
| [apps/api/vitest.config.mts](../../apps/api/vitest.config.mts) | Test environment |
| [apps/api/src/app.test.ts](../../apps/api/src/app.test.ts) | Health and 404 tests |

## 6. Important functions, classes and responsibilities

| Name | Responsibility |
|---|---|
| `envSchema` / `loadEnv()` / `env` | Parse, coerce and freeze configuration; exit on error |
| `logger` | Application logger. Level depends on `NODE_ENV`; redacts the authorization header. |
| `app` | The Express application (no port) |
| `AppError(statusCode, code, message)` | An error that carries the HTTP status and a machine-readable code |
| `notFound()`, `forbidden()`, `unauthorized()` | Short factories for common `AppError`s |
| `notFoundHandler` | Converts "no route matched" into a 404 `AppError` |
| `errorHandler` | Converts any error into the JSON error envelope |

## 7. Step-by-step execution flow (API startup)

1. `pnpm dev:api` runs `tsx watch --env-file=../../.env src/server.ts`. The `.env` file is loaded into `process.env`.
2. `server.ts` imports `app.ts`. That imports `config/logger.ts`, which imports `config/env.ts`, which **validates the environment immediately**. Invalid config means the process exits here.
3. Importing the routers pulls in the repositories, which import `@insightflow/database`. The Prisma client is created and `DATABASE_URL` is checked again. The ingestion queue module creates a BullMQ `Queue`, which opens a Redis connection.
4. `app.ts` registers the middleware, routers, 404 handler and error handler, in that order.
5. `server.ts` calls `app.listen(env.PORT)` and logs `"API listening"`.

## 8. Important code snippets

**Environment validation, fail-fast** ([env.ts](../../apps/api/src/config/env.ts)):

```ts
const envSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
    S3_ENDPOINT: z.string().min(1).optional(),
    S3_REGION: z.string().min(1).default("us-east-1"),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
})

function loadEnv(): Env {
    const result = envSchema.safeParse(process.env);
    if(!result.success){
        console.error("Invalid environment configuration:");
        for(const issue of result.error.issues){
            console.error(`  - ${issue.path.join(".")}: ${issue.message} `);
        }
        process.exit(1);
    }
    return Object.freeze(result.data);
}
```

- `z.coerce.number()` matters because environment variables are **always strings**; `"4000"` becomes `4000`.
- The error output shows the variable *name* and the *rule* it broke, never the value, so secrets don't end up in logs.
- `Object.freeze` stops any code from changing configuration at runtime.

**Logger** ([logger.ts](../../apps/api/src/config/logger.ts)):

```ts
export const logger = pino({
    level: env.NODE_ENV === "test" ? "silent" : env.NODE_ENV === "production" ? "info" : "debug",
    redact: ["req.headers.authorization", "req.headers.cokkie"],
    ...(env.NODE_ENV === "development" && {
        transport: { target: "pino-pretty", options: {colorize: true}},
    }),
});
```

**App/server split** ([server.ts](../../apps/api/src/server.ts)):

```ts
app.listen(env.PORT, () => {
    logger.info({port: env.PORT, nodeEnv: env.NODE_ENV }, "API listening");
});
```

**Centralized error handling** ([error-handler.ts](../../apps/api/src/middleware/error-handler.ts), condensed excerpt):

```ts
if(err instanceof AppError){
    const body: ApiError = { success: false, message: err.message, error: {code: err.code} };
    res.status(err.statusCode).json(body);
    return;
}
…
console.error("UNHANDLED: ", err);
logger.error({err}, "Unhandled error");
res.status(500).json({ success: false, message: "Internal server error", error: {code: "INTERNAL_ERROR"} });
```

**Test environment** ([vitest.config.mts](../../apps/api/vitest.config.mts), excerpt):

```ts
test:{
    environment: "node",
    fileParallelism: false,
    env:{
        NODE_ENV: "test",
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://test:test@localhost:5433/test",
        REDIS_URL: "redis://localhost:6378",
        JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123",
        …
    },
},
```

## 9. Technical decisions and why they were made

| Decision | Reason | Source of the reason |
|---|---|---|
| Vitest instead of Jest | Compatibility of ts-jest with TypeScript 7 was unverified | Documented in [progress.md](../progress.md) |
| Prisma pinned to exactly 7.10.1 | `latest` resolved to an 8.0 release candidate | Documented in progress.md |
| Redis on host port 6378 | Port 6379 is used by another local container | Documented in progress.md |
| pgvector Docker image from day one | Vector search is planned for later AI phases. The image is ready, but the extension isn't enabled. | Inferred from README/progress |
| `app.ts` / `server.ts` split | Supertest can drive `app` without listening on a port | Commit `4e53f82` ("split app and server, add centralized error handling") |
| Request log trimmed to id/method/url/status | Default pino-http output is very verbose | Commits `729afc4`, `9dd2376` ("trim request log output") |
| `fileParallelism: false` in tests | All test files share one test database and wipe it in `beforeEach`; running files in parallel would let them delete each other's data | Inferred from the tests' `deleteMany()` setup |

## 10. Alternative approaches and trade-offs

| Alternative | Trade-off |
|---|---|
| Turborepo or Nx on top of pnpm | Build caching and task graphs. More tooling than this size needs today. |
| `dotenv` package | Same result; Node's built-in `--env-file` / `process.loadEnvFile` needs no dependency |
| Winston instead of pino | Very flexible; pino is faster and JSON-first |
| NestJS instead of Express | Structure built in (modules, DI, pipes). Heavier, more magic. Express keeps every step visible, which helps learning. |
| Jest | More common in job descriptions; Vitest has a near-identical API |

## 11. Failure scenarios and edge cases

- **Missing or short `JWT_ACCESS_SECRET` (< 32 chars):** the API prints the issue and exits with code 1, before any request is served.
- **PostgreSQL down at startup:** creating the client doesn't connect, so the API still starts. The first query fails and becomes a 500. `/health` still says "ok" because it doesn't check dependencies.
- **Redis down at startup:** the API still starts; the Redis client keeps trying to reconnect in the background. While Redis is unreachable, `ingestionQueue.add` during an upload will error or stall. This exact behaviour hasn't been tested. 🔍 Not verified.
- **pino-http ignores the app logger** ([app.ts:23-30](../../apps/api/src/app.ts#L23-L30)). Request logs still print during tests (you see them in the test output), and the logger's `redact` list isn't applied to them. Currently harmless, because the serializers only log id, method and URL.
- **Typo:** `"req.headers.cokkie"` should be `"req.headers.cookie"`.
- **Unhandled errors are logged twice:** once with `console.error` (looks like a debugging leftover), once with `logger.error`.
- **Unused imports** in `app.ts`: `logger`, and `timeStamp` from `"console"` (found with `tsc --noUnusedLocals`).

## 12. Security considerations

- `helmet()` sets defensive HTTP headers.
- Secrets live in `.env`, which is **git-ignored** and has never been committed (verified in the audit). `.env.example` holds placeholders.
- Env validation errors never print values.
- The 500 response is generic, so stack traces and SQL never reach the client.
- The JWT secret must be at least 32 characters.
- ⚠️ `cors()` allows every origin. This is acceptable while there's no browser client; tighten it before adding one.

## 13. Testing approach

- [app.test.ts](../../apps/api/src/app.test.ts): `GET /api/v1/health` returns 200 with `data.status === "ok"`, and an unknown route returns exactly `{ success:false, message:"Route GET /api/v1/nope not found", error:{code:"NOT_FOUND"} }`.
- Tests import `app` directly; Supertest sends requests in memory.
- **Prerequisites:** a separate, migrated test database (from `TEST_DATABASE_URL`) and Redis on `localhost:6378`. Setup is in the root [README](../../README.md).
- Result on 2026-12-18: all 63 API tests and 9 worker tests pass.

## 14. Common interview questions

1. *Why validate environment variables at startup?* So bad configuration fails before serving traffic, with a clear message, instead of as a confusing runtime error.
2. *Why split `app` and `server`?* Testability: Supertest needs the app object, not a listening port.
3. *Why structured logs?* Machines can filter them by field (status code, request id). Free text can only be grepped.
4. *What's the difference between `tsx` and `tsc` here?* `tsx` runs code without checking types; `tsc --noEmit` checks types without running anything.
5. *Why Docker Compose?* Everyone gets the same versions of PostgreSQL, Redis and MinIO with one command.

## 15. Advanced follow-up questions

- *Your health check returns "ok" even if PostgreSQL is down. Is that right?* It's a **liveness** check ("the process is up"). A **readiness** check ("I can serve traffic") should also ping PostgreSQL and Redis. Orchestrators like Kubernetes use the two differently.
- *How would you correlate logs between the API and the worker for one upload?* Put a correlation id (the ingestion job id or a request id) in BullMQ job data, and log it as a field in both processes.
- *How would you ship this to production?* Add build or bundle scripts (today the apps only run under `tsx`), Dockerfiles, CI running typecheck and tests, and secrets from a secret manager instead of `.env`.

## 16. Interview explanation (DRAFT: personalize before using)

> "I set the project up as a pnpm monorepo with two runnable apps, an Express API and a BullMQ worker, plus shared packages for the Prisma client, Zod schemas and TypeScript config. Local infrastructure is a Docker Compose file with PostgreSQL, Redis and MinIO. The API validates its environment with Zod on startup and exits immediately if something is missing. It logs structured JSON with pino, and every error goes through one error-handling middleware, so clients always get the same `{ success, message, error: { code } }` shape. I split the Express app from the server so the tests can drive the app in memory with Supertest. Gaps I'd still close: the request logger isn't wired to the configured logger, the health check doesn't check dependencies, and there's no production build or CI yet."
