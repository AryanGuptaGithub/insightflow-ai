# TypeScript and Node.js (as used in InsightFlow AI)

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`.

## Node.js in one minute

Node.js runs JavaScript outside the browser. Its defining feature is a **single-threaded event loop**: one thread runs your JavaScript, and slow operations (network, disk, database) are handed to the operating system or a small thread pool. When they finish, their callbacks or promises are queued back onto the event loop.

**Why it matters for this project:**
- An API server spends most of its time **waiting** (on PostgreSQL, Redis, S3). Node handles thousands of waiting requests on one thread, because waiting doesn't block.
- **CPU-heavy** work *does* block the loop. Examples: hashing passwords, parsing a 5 MB CSV synchronously.
  - Argon2 runs in native code off the main thread, so `await hashPassword()` doesn't freeze other requests.
  - `csv-parse/sync` **does** run on the main thread. In the API it only parses the first 6 rows (preview). The full parse happens in the **worker** process, so the API stays responsive.

## async / await

```ts
// apps/api/src/modules/auth/auth.service.ts
async login(input: LoginInput) {
    const user = await authRepository.findUserByEmail(input.email);   // pauses this function, not the server
    if(!user || !(await verifyPassword(user.passwordHash, input.password))){
        throw unauthorized("Invalid email or password");               // becomes a rejected promise
    }
    …
}
```

- An `async` function always returns a **Promise**.
- `await` pauses that function until the promise settles; other requests keep running.
- `throw` inside an `async` function rejects its promise. **Express 5** catches rejected promises from route handlers and passes them to the error handler. That's why controllers here have no `try/catch`.
- A rejected promise that **nobody** handles is an "unhandled rejection". Since Node 15 that **crashes the process** by default. This matters for the worker's async `failed` event handler ([06-background-jobs.md](../implementation/06-background-jobs.md)).

## TypeScript: what it adds

TypeScript is JavaScript plus **static types**, checked before the code runs. The types are erased at runtime.

| Feature | Where you see it here | Why it helps |
|---|---|---|
| `strict: true` | [tsconfig.base.json](../../packages/config/tsconfig.base.json) | Catches `null`/`undefined` mistakes, implicit `any`, and more |
| Types inferred from Zod schemas | `export type RegisterInput = z.infer<typeof registerSchema>;` in [shared/src/auth.ts](../../packages/shared/src/auth.ts) | One source of truth: the runtime validator *is* the type |
| Generics | `ApiSuccess<T>` in [shared/src/index.ts](../../packages/shared/src/index.ts); `new Queue<IngestionJobData>(...)` | Typed response bodies and typed job payloads |
| Declaration merging | [types/express.d.ts](../../apps/api/src/types/express.d.ts) adds `userId`, `organizationId`, `memberRole` to Express's `Request` | Middleware can attach data with type safety |
| `import type` | `import type { Request, Response } from "express"` | Imports used only for types are erased entirely |
| `as const` | `role: "OWNER" as const` in the organizations service | Keeps the literal type `"OWNER"` instead of widening to `string` |
| Prisma's generated types | `Prisma.FeedbackCreateManyInput` in the worker | Insert objects are checked against the database schema |

### Escape hatches, and their risks

TypeScript lets you override the checker. This codebase uses a few. Know them, because interviewers like to ask about them:

| Escape hatch | Example | Risk |
|---|---|---|
| Non-null assertion `!` | `req.userId!` in controllers; `process.env["S3_BUCKET"]!` in the worker | You promise it's not `undefined`. If middleware order changes or an env var is missing, it fails at runtime. |
| Type assertion `as` | `const mapping = job.mapping as ColumnMapping;` in [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) | The value is `Json \| null` from the database. `as` doesn't check anything; if it's `null`, `m.content` throws. Safer: `columnMappingSchema.parse(job.mapping)`. |
| `unknown` (the safe one) | `mappingRaw: unknown` in `ingestionService.upload` | Forces you to narrow the value before using it. That's why the code checks `typeof === "string"` and then runs Zod. |

**Rule of thumb:** data crossing a boundary (HTTP body, environment, database JSON, queue payload) should be `unknown` and **validated**, not asserted. The API does this for bodies and env. The worker doesn't yet.

## Runtime validation with Zod

Types disappear at runtime, so they can't protect you from a bad HTTP body. **Zod** validates at runtime *and* produces the static type:

```ts
// packages/shared/src/auth.ts
export const registerSchema = z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email()),
    password: z.string().min(8).max(128),
});
```

Note `.trim()` and `.toLowerCase()`: Zod 4 can **transform** values as well as check them. `validateBody` replaces `req.body` with the transformed result, so the email arrives lower-cased (tested: "treats emails case-insensitively").

## Module systems: CommonJS vs ES modules

| | CommonJS (CJS) | ES modules (ESM) |
|---|---|---|
| Syntax at runtime | `require()`, `module.exports` | `import`, `export` |
| How Node picks it | the default for `.js`/`.ts` without `"type": "module"` | `"type": "module"`, or the `.mjs`/`.mts` extensions |
| Relative import extensions | optional (`"./auth"`) | **required** (`"./auth.js"`) |

**This repository is CommonJS:** no `package.json` sets `"type": "module"`. You write TypeScript `import` syntax, but with `module: "Node16"` it's emitted as CommonJS, so extensionless relative imports work. The one ESM file is [apps/api/vitest.config.mts](../../apps/api/vitest.config.mts) (the `.mts` extension). **New packages should follow the CommonJS convention** to avoid import breakage.

## How the TypeScript actually runs

| Tool | What it does | Used for |
|---|---|---|
| `tsx` | Strips types with esbuild and runs the result; **no type checking** | `dev` scripts for the API and worker; one-off scripts |
| `tsc --noEmit` (TypeScript **7.0.2**, the native Go-based compiler) | Type-checks everything; writes nothing | `pnpm typecheck` |
| Vitest | Transforms TypeScript itself (via Vite/esbuild) | Tests |

Because `tsx` doesn't type-check, **a type error can still run in dev**. `pnpm typecheck` is the gate.

## Node built-ins used in this project

| API | Where | Purpose |
|---|---|---|
| `crypto.randomBytes(32)` | [refresh-token.ts](../../apps/api/src/utils/refresh-token.ts) | Cryptographically secure random refresh tokens |
| `crypto.createHash("sha256")` | refresh-token.ts, [normalize.ts](../../apps/worker/src/services/normalize.ts) | Token hashing, content fingerprints |
| `crypto.randomUUID()` | auth service, ingestion service | Token family ids, storage keys |
| `process.loadEnvFile(path)` | [prisma.config.ts](../../packages/database/prisma.config.ts), [vitest.config.mts](../../apps/api/vitest.config.mts) | Load `.env` without the `dotenv` package. Verified: it **doesn't override** variables already set. |
| `--env-file` flag | `dev` scripts | Same thing, at process start |
| `process.on("SIGTERM")` | [worker.ts](../../apps/worker/src/worker.ts) | Graceful shutdown |
| `process.exit(1)` | [env.ts](../../apps/api/src/config/env.ts) | Fail fast on bad config |

## Environment variables are strings

`process.env.PORT` is always a string (or `undefined`). That's why the env schema uses `z.coerce.number()`. The worker reads `Number(url.port) || 6379` by hand, and uses `process.env["S3_REGION"] ?? "us-east-1"` for defaults.

## Common interview questions

1. *Is Node single-threaded?* Your JavaScript runs on one thread. I/O and some native work (like Argon2 hashing) use the OS or a thread pool. CPU-heavy JavaScript blocks everything, which is one reason CSV processing runs in a separate worker process.
2. *What happens when an async Express handler throws?* In Express 5, the rejected promise is forwarded to the error middleware automatically. Express 4 needed a wrapper or `try/catch`.
3. *Difference between `unknown` and `any`?* `any` turns checking off. `unknown` forces you to narrow the value before use.
4. *Why Zod if you already have TypeScript?* TypeScript types are erased at runtime; external input must be validated at runtime. `z.infer` keeps one source of truth.
5. *Why does `tsx` run code with type errors?* It only strips types. Type checking is a separate `tsc` step.

## Advanced follow-ups

- *Where does this code risk blocking the event loop?* The synchronous CSV parse in the worker (fine in a dedicated process, with 5 MB files); a synchronous parse of a large file in the API would hurt. A streaming parser avoids both.
- *Why is `job.mapping as ColumnMapping` a code smell?* It asserts a database JSON value without validating it. Use the shared Zod schema to parse it, and fail the job with a clear reason.
- *How would you make the worker's config as safe as the API's?* Its own Zod env schema loaded at startup (the same pattern as `apps/api/src/config/env.ts`), exiting with clear messages.
