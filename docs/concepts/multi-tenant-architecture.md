# Multi-Tenant Architecture

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`. The implementation walkthrough is in [03-multi-tenancy.md](../implementation/03-multi-tenancy.md).

## What multi-tenancy is

A **multi-tenant** system serves many customers (**tenants**) from one deployment. Each tenant experiences it as "their own" product, and **must never see another tenant's data**. In InsightFlow, a tenant is an **organization**. Inside a tenant, data is further split into **workspaces**.

## The three classic isolation models

| Model | How data is separated | Pros | Cons |
|---|---|---|---|
| **Shared database, shared schema** (InsightFlow) | One set of tables; every row carries a tenant id | Cheapest; one migration path; easy cross-tenant analytics for operators | Isolation depends on every query being filtered correctly; "noisy neighbours" share resources |
| Shared database, schema per tenant | `tenant_a.feedback`, `tenant_b.feedback` | Stronger separation; per-tenant restore is easier | Migrations run N times; connection and search-path management |
| Database per tenant | separate databases or clusters | Strongest isolation, per-tenant scaling and compliance | Expensive; operational overhead grows with the tenant count |

Most B2B SaaS products start with the shared schema and add **defence in depth**.

## Layers of isolation (defence in depth)

```mermaid
flowchart TD
    req["Request: /organizations/:id/workspaces/:wsId/..."] --> L1
    L1["1. Authentication<br/>who is calling? (JWT → req.userId)"] --> L2
    L2["2. Tenant membership<br/>is the user in org :id? (requireMembership)"] --> L3
    L3["3. Role check<br/>may this role do this? (requireRole, service rules)"] --> L4
    L4["4. Scoped queries<br/>every lookup filtered by organizationId / workspaceId"] --> L5
    L5["5. Database policy (Row-Level Security)<br/>NOT IMPLEMENTED: Phase 6, ADR 0001"]:::todo
    classDef todo stroke-dasharray: 5 5,color:#888;
```

| Layer | InsightFlow implementation | Status |
|---|---|---|
| 1. Authentication | [authenticate.ts](../../apps/api/src/middleware/authenticate.ts) | ✅ |
| 2. Membership | [organization-access.ts](../../apps/api/src/middleware/organization-access.ts): `findMembership(userId, orgId)` → 404 if none | ✅ |
| 3. Authorization | [require-role.ts](../../apps/api/src/middleware/require-role.ts) + owner rules in [organizations.service.ts](../../apps/api/src/modules/organizations/organizations.service.ts) | ✅ |
| 4. Scoped queries | `workspace.findFirst({ where: { id, organizationId } })`; `ingestionJob.findFirst({ where: { id, workspaceId } })` | ✅ |
| 5. Row-Level Security | — | ❌ deferred ([ADR 0001](../adr/0001-defer-rls.md)) |
| Tests | cross-tenant tests in the organizations and ingestion test files | ✅ |

## Tenant context propagation

The **tenant context** is "which tenant is this request acting for". Getting it right means:

1. **Derive it once, in one place:** `requireMembership` validates `:id` and sets `req.organizationId`.
2. **Use only the derived value downstream.** Controllers pass `req.organizationId!` to services, never `req.params.id` directly.
3. **Re-check child ids against the parent.** `:workspaceId` is looked up *with* `organizationId`; `:jobId` *with* `workspaceId`.

Getting step 3 wrong is the classic **IDOR** bug (Insecure Direct Object Reference): "I'm a member of org B, so let me request org B's URL with org A's workspace id." The test "cannot reach org A's workspace through org B's URL" proves this is handled.

## 404 vs 403

| Situation | Response | Reason |
|---|---|---|
| Not a member of the organization (or the id doesn't exist, or is malformed) | **404** | Don't reveal that the tenant exists |
| Member, but the role is too low | **403** | They already know it exists; tell them it's a permission problem |

## Row-Level Security (the planned layer)

PostgreSQL **RLS** attaches a filter to a table that the database applies to *every* query, even one where the developer forgot the `WHERE`. A sketch of how it would work here (from ADR 0001's consequences; **not implemented**):

```sql
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workspaces
  USING (organization_id = current_setting('app.organization_id')::uuid);
```

```ts
// per request, inside a transaction (illustrative only)
await prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT set_config('app.organization_id', ${orgId}, true)`; // true = local to this transaction
  return tx.workspace.findMany();
});
```

Requirements the ADR calls out:
- The app must connect as a **non-superuser** role (superusers bypass RLS).
- Every repository must run its queries inside such a transaction.
- Tables like `feedback` that only carry `workspace_id` need policies that join through `workspaces`, or their own denormalized `organization_id`.

**Why defer it?** The ADR's reasoning: faster progress on ingestion and AI now, with cross-tenant tests covering the application-level isolation until Phase 6.

## RBAC in this project

**Role-Based Access Control:** permissions follow from a role, not from individual grants.

| Role | Intended for | Can |
|---|---|---|
| OWNER | account owners | everything, including managing owners and deleting workspaces |
| ADMIN | team leads | manage members (not owners), create and edit workspaces |
| MEMBER | analysts | upload data and retry jobs; read everything |
| VIEWER | stakeholders | read only |

**Invariant:** an organization always has at least one OWNER (enforced in the service, except under concurrent demotion; see [database-transactions.md](database-transactions.md)).

## Noisy neighbours and fairness

Shared infrastructure means one tenant's big uploads can slow everyone else. Today:
- Uploads are capped at 5 MB.
- The worker processes 2 jobs at a time, **first come, first served**, with no per-tenant fairness.

Options for later: per-tenant rate limits, per-tenant queues or BullMQ groups, priority for small jobs.

## Common interview questions

1. *What tenancy model do you use, and why?* Shared database and shared schema with tenant-id columns: the simplest to operate at this stage, with isolation enforced in middleware and queries, and RLS planned.
2. *How do you prevent IDOR in nested URLs?* Validate the child id against the parent tenant in the same query.
3. *Why 404 instead of 403 across tenants?* To avoid leaking which ids exist.
4. *How do you test tenant isolation?* Two users, two organizations; attempt every cross-tenant access path and expect 404.

## Advanced follow-ups

- *What's the biggest risk of app-level isolation?* A future query (an analytics endpoint, a background job) that forgets the tenant filter. RLS or a repository layer that **requires** a tenant id parameter mitigates it.
- *How would background jobs respect tenancy?* The job carries ids that resolve to one workspace, and every write uses that workspace id. With RLS, the worker would also set the session variable per job.
- *How would you migrate a large tenant to its own database later?* Keep the tenant id on every row (already done). Copy the tenant's rows, switch routing via a tenant → connection map, then delete the source rows.
