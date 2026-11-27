# InsightFlow AI

AI-powered multi-tenant customer intelligence platform.

Turns raw customer feedback (CSV uploads today, more sources later) into
sentiment analysis, recurring-issue detection, and evidence-backed
business recommendations.

## Status

Under active development. See [docs/progress.md](docs/progress.md).

## Tech stack

Next.js, Express, PostgreSQL + pgvector, Prisma, BullMQ + Redis,
TypeScript, pnpm monorepo.

## Structure

- `apps/`: web frontend, API, background worker
- `packages/`: shared database, AI, types and config packages
- `infrastructure/`: Docker and scripts
- `docs/`: architecture, database, API docs and progress notes


## Setup steps
- pnpm install
- docker compose up -d
- copy .env.example to .env
-  pnpm db:generate 
- pnpm db:migrate 
- pnpm test