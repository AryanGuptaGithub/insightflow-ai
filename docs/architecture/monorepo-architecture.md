# Monorepo Architecture

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).

## What a monorepo is, and why this project uses one

A **monorepo** is a single Git repository that holds several related projects ("packages"). InsightFlow has two runnable applications, the API and the worker. They need the same database client, the same types and the same TypeScript settings.

In separate repositories you would have to publish and version shared code and keep the copies in sync. In one repository, a change to the database schema and the code that uses it can land in **one commit**, and the type checker checks both sides together.

**pnpm workspaces** make this work. [pnpm-workspace.yaml](../../pnpm-workspace.yaml) declares which folders are packages:

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

## The packages and how they depend on each other

```mermaid
flowchart TD
    api["@insightflow/api<br/>apps/api"]
    worker["@insightflow/worker<br/>apps/worker"]
    db["@insightflow/database<br/>packages/database"]
    shared["@insightflow/shared<br/>packages/shared"]
    config["@insightflow/config<br/>packages/config"]
    ai["@insightflow/ai<br/>packages/ai (empty)"]:::empty

    api --> db
    api --> shared
    api -. devDependency .-> config
    worker --> db
    worker -. devDependency .-> config
    db -. "extends ../config/tsconfig.base.json<br/>(file path, not a dependency)" .-> config
    shared -.-> config
    ai -.-> config
    classDef empty stroke-dasharray: 5 5,color:#888;
```

| Package | Folder | What it contains | Depends on |
|---|---|---|---|
| `@insightflow/api` | `apps/api` | Express app: middleware, modules (auth, organizations, workspaces, ingestion), S3 wrapper, queue producer | database, shared (config as dev) |
| `@insightflow/worker` | `apps/worker` | BullMQ worker, CSV processor, normalization | database (config as dev) |
| `@insightflow/database` | `packages/database` | `schema.prisma`, 5 migrations, the generated Prisma client, a singleton `prisma` export | `@prisma/client`, `@prisma/adapter-pg`, `pg` |
| `@insightflow/shared` | `packages/shared` | Zod request schemas (auth, organizations, workspaces, column mapping) and `ApiSuccess`/`ApiError` types | `zod` |
| `@insightflow/config` | `packages/config` | `tsconfig.base.json` only | none |
| `@insightflow/ai` | `packages/ai` | `export {};`. Reserved for Phase 3. | none |

Notes:
- The **worker does not depend on `@insightflow/shared`**. It defines its own `ColumnMapping` type in [normalize.ts](../../apps/worker/src/services/normalize.ts), which duplicates the shape of `columnMappingSchema` in [packages/shared/src/ingestion.ts](../../packages/shared/src/ingestion.ts). If one changes, the other can silently drift.
- Internal dependencies use the `workspace:*` protocol, e.g. `"@insightflow/database": "workspace:*"`. pnpm links the local folder instead of downloading anything from npm.

## How internal packages are consumed: source, not build output

Every library package points its entry at **TypeScript source**:

```json
// packages/database/package.json (excerpt)
"main": "src/index.ts",
"types": "src/index.ts",
```

So when the API runs `import { prisma } from "@insightflow/database"`, Node (through `tsx`) loads `packages/database/src/index.ts` directly. There's no build step in between.

- **Benefit:** a change in a shared package takes effect immediately, and "Go to definition" lands on real source.
- **Cost:** the whole system **only runs under `tsx`**. `apps/api/package.json` says `"main": "dist/server.js"`, but no script produces `dist/`. Even a compiled API would fail, because the packages it imports are `.ts` files that plain Node cannot run. A production build needs a strategy: compile every package, or bundle the apps (e.g. with esbuild or tsup). That's [an open task](../learning/things-i-need-to-improve.md).

## TypeScript configuration

[packages/config/tsconfig.base.json](../../packages/config/tsconfig.base.json) is the shared base:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "lib": ["ES2022"],
    "types": ["node"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "sourceMap": true
  }
}
```

The apps extend it via the package name (`"extends": "@insightflow/config/tsconfig.base.json"`). The library packages extend it via a relative path (`"../config/tsconfig.base.json"`) and set `"noEmit": true`, because they are never compiled on their own.

**Two tools play different roles.** Know which is which:

| Tool | Job | Checks types? |
|---|---|---|
| `tsx` (dev scripts) | Runs `.ts` files directly by stripping types on the fly (esbuild-based) | **No**: code with type errors still runs |
| `tsc --noEmit` (`typecheck` scripts) | Type-checks without writing files. The repo uses **TypeScript 7.0.2**, the native (Go) compiler | Yes |

So `pnpm typecheck` is the only thing that enforces types. Run it before committing.

## Module system: CommonJS, with extensionless imports

No `package.json` in the repo sets `"type": "module"`, so Node treats the compiled code as **CommonJS** (`require`/`module.exports`). TypeScript's `import` syntax is still used everywhere; under `module: Node16` it is emitted as CommonJS for these packages.

One practical consequence: relative imports **omit file extensions**, and that's valid here:

```ts
// apps/api/src/app.ts
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
```

If a package switched to `"type": "module"`, `Node16` resolution would demand explicit `.js` extensions (`"./middleware/error-handler.js"`), and the imports would break. **Keep new packages, such as `packages/ai` in Phase 3, on the same CommonJS convention.**

The exception is [apps/api/vitest.config.mts](../../apps/api/vitest.config.mts): the `.mts` extension marks that single file as an ES module, which is what Vitest config files expect.

## Scripts: what runs from where

| Command (run at the repo root) | What it does |
|---|---|
| `pnpm install` | Installs everything and links workspace packages |
| `pnpm dev:api` | `pnpm --filter @insightflow/api dev` → `tsx watch --env-file=../../.env src/server.ts` |
| `pnpm --filter @insightflow/worker dev` | Starts the worker (there is **no** root shortcut for it) |
| `pnpm typecheck` | `pnpm -r typecheck` → `tsc --noEmit` in every package that has the script (6 of 7; `config` has none) |
| `pnpm test` | `pnpm -r test` → `vitest run` in api and worker (the only packages with a `test` script) |
| `pnpm --filter @insightflow/database db:generate` | `prisma generate --no-hints` → writes the client to `packages/database/src/generated/prisma` |
| `pnpm --filter @insightflow/database db:migrate` | `prisma migrate dev` against `DATABASE_URL` |
| `pnpm --filter @insightflow/database db:validate` | `prisma validate` |

`-r` means "recursive: run in every workspace package that defines the script". `--filter <name>` means "run only in this package".

> ⚠️ Older docs used `pnpm db:generate` / `pnpm db:migrate`. Those **do not exist at the root**; use the `--filter` forms above.

## Environment variables in a monorepo

There is **one** `.env` file, at the repository root. Each consumer loads it differently:

| Consumer | How it loads `../../.env` |
|---|---|
| API and worker dev servers | `tsx watch --env-file=../../.env` (a Node flag) |
| Prisma CLI | [prisma.config.ts](../../packages/database/prisma.config.ts) calls `process.loadEnvFile(...)` |
| API tests | [vitest.config.mts](../../apps/api/vitest.config.mts) calls `process.loadEnvFile(...)`, then **overrides** `DATABASE_URL` with `TEST_DATABASE_URL` |

**Precedence (verified):** `process.loadEnvFile` does **not** overwrite a variable that is already set in the shell. That's why this works for pointing Prisma at the test database:

```bash
DATABASE_URL="<value of TEST_DATABASE_URL>" pnpm --filter @insightflow/database exec prisma migrate deploy
```

The API validates its variables with Zod at startup ([env.ts](../../apps/api/src/config/env.ts)). The worker reads `process.env` directly **without validation**, a known gap.

## Native dependencies and pnpm build approval

pnpm 11 doesn't run package install scripts unless they're approved. [pnpm-workspace.yaml](../../pnpm-workspace.yaml) approves the ones that need native or binary builds:

```yaml
allowBuilds:
  '@prisma/engines': true
  argon2: true          # native password hashing addon
  esbuild: true         # used by tsx / vitest
  msgpackr-extract: true  # optional native speed-up used by BullMQ
  prisma: true
```

The pnpm version is pinned through `"packageManager": "pnpm@11.1.3"` in the root `package.json`, so Corepack picks the same version on every machine.

## Generated code

Prisma generates a typed client from `schema.prisma` into `packages/database/src/generated/prisma`. That folder is **ignored by git** ([packages/database/.gitignore](../../packages/database/.gitignore)). After cloning, or after any schema change, you must run `pnpm --filter @insightflow/database db:generate`, or imports of `@insightflow/database` fail to type-check.

## Internal layering inside the API

The monorepo splits code *between* packages. Inside `apps/api`, each feature module splits code by *responsibility*:

```
modules/<feature>/
  <feature>.routes.ts      # URL + middleware chain (auth, role, validation) → controller method
  <feature>.controller.ts  # reads req, calls service, shapes the HTTP response (status + envelope)
  <feature>.service.ts     # business rules; throws AppError; no Express objects
  <feature>.repository.ts  # Prisma queries only
  <feature>.test.ts        # HTTP-level tests with Supertest
```

The workspace and ingestion modules have **no routes file**; their routes are registered inside [organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts) because their URLs are nested under `/organizations/:id/...`. One exception to the layering: [ingestion.service.ts](../../apps/api/src/modules/ingestion/ingestion.service.ts) calls `prisma.$transaction` directly instead of going through its repository.

## Known structural gaps

| Gap | Effect |
|---|---|
| No build or start scripts | Cannot produce deployable artifacts (see above) |
| Worker doesn't use `@insightflow/shared` | `ColumnMapping` is duplicated |
| S3 client built separately in api and worker | Configuration can drift |
| No ESLint, Prettier or Biome, no CI | Style and unused code aren't enforced. A strict `tsc --noUnusedLocals` run found 3 unused symbols in the API. |
| `infrastructure/docker` and `infrastructure/scripts` are empty | Git doesn't track empty folders, so a fresh clone won't have them |

## Interview angle

- **"Why a monorepo?"** Two deployables share a database schema and types. One repo gives atomic changes and a single type check across all of them. The trade-off: tooling has to understand workspaces, and builds get harder (shown here by the missing production build).
- **"Why consume TypeScript source instead of building packages?"** It removes a build step during development and keeps feedback fast. The cost is a dependency on `tsx` at runtime until a bundling step is added.
