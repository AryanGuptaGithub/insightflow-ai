# 04: Workspaces

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** ✅ Full CRUD implemented and tested (6 tests). 🟡 Gaps: deleting a workspace leaves its files in MinIO and its queued jobs in Redis; the GET response message says "Workspace updated".

## 1. What problem does this feature solve?

One company has feedback from different products, teams or channels: support tickets, app-store reviews, NPS surveys. Mixing them makes analysis meaningless. A **workspace** is a container *inside* an organization that keeps one dataset together: its uploads, jobs and feedback.

## 2. Why is this feature needed?

Every ingestion job and every feedback row belongs to a workspace (`workspace_id` is required on `data_sources`, `ingestion_jobs` and `feedback`). Future AI analysis and dashboards will also work per workspace. The workspace is the **second level** of tenant scoping: organization → workspace.

## 3. Fundamental concepts (beginner level)

- **CRUD:** Create, Read, Update, Delete, the four basic operations on a resource.
- **Nested resources:** a workspace only exists inside an organization, so its URL is nested: `/organizations/:id/workspaces/:workspaceId`.
- **DTO (Data Transfer Object):** the shape you send to clients, often a subset of the database row. Here the `toPublic()` function builds it.
- **Check-then-act:** read something to check a condition, then write. Simple, but there's a small window where the data can change between the two steps.

## 4. How it works in InsightFlow AI

| Method & path | Role required | Result |
|---|---|---|
| `GET /organizations/:id/workspaces` | any member | 200, list (oldest first) |
| `POST /organizations/:id/workspaces` | OWNER, ADMIN | 201, created |
| `GET /organizations/:id/workspaces/:workspaceId` | any member | 200 |
| `PATCH /organizations/:id/workspaces/:workspaceId` | OWNER, ADMIN | 200, partial update |
| `DELETE /organizations/:id/workspaces/:workspaceId` | **OWNER only** | 200, deleted (cascades) |

Input: `{ name: 2–100 chars (trimmed), description?: ≤ 500 chars }`. PATCH accepts any subset, via `workspaceSchema.partial()`.

## 5. Actual source file paths

| File | Role |
|---|---|
| [organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts) (lines 39–47) | Workspace routes; there's no separate routes file |
| [workspaces.controller.ts](../../apps/api/src/modules/workspaces/workspaces.controller.ts) | HTTP layer |
| [workspaces.service.ts](../../apps/api/src/modules/workspaces/workspaces.service.ts) | `getOrThrow`, DTO mapping |
| [workspaces.repository.ts](../../apps/api/src/modules/workspaces/workspaces.repository.ts) | Prisma queries |
| [packages/shared/src/organisation.ts](../../packages/shared/src/organisation.ts) | `workspaceSchema` |
| [organizations.test.ts](../../apps/api/src/modules/organizations/organizations.test.ts) (`describe("workspaces")`) | Tests |

## 6. Important functions and responsibilities

| Function | Responsibility |
|---|---|
| `getOrThrow(id, organizationId)` | **The isolation guard:** UUID check, then `findFirst({ where: { id, organizationId } })`, or 404 |
| `toPublic(w)` | Returns only `id, organizationId, name, description, createdAt` |
| `workspacesService.get` | Also used by the **ingestion** controller to confirm a workspace belongs to the caller's organization |
| `workspacesRepository.findInOrg` | The tenant-filtered lookup |

## 7. Step-by-step execution flow (PATCH)

1. `authenticate` → `requireMembership` (sets `req.organizationId`) → `requireRole("OWNER","ADMIN")` → `validateBody(workspaceSchema.partial())`.
2. `workspacesController.update` → `workspacesService.update(workspaceId, organizationId, body)`.
3. `getOrThrow`: is it a UUID? Does it exist **in this organization**? Otherwise 404.
4. `workspacesRepository.update(id, input)` → 200 with the DTO.

## 8. Important code snippets

**The isolation guard** ([workspaces.service.ts](../../apps/api/src/modules/workspaces/workspaces.service.ts)):

```ts
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getOrThrow(id: string, organizationId: string) {
  if (!UUID.test(id)) throw notFound("Workspace not found");
  const w = await workspacesRepository.findInOrg(id, organizationId);
  if (!w) throw notFound("Workspace not found");
  return w;
}
```

**Tenant-filtered query** ([workspaces.repository.ts](../../apps/api/src/modules/workspaces/workspaces.repository.ts)):

```ts
findInOrg: (id: string, organizationId: string ) =>
    prisma.workspace.findFirst({ where: { id, organizationId } }),
```

**Routes with roles** ([organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts)):

```ts
organizationsRouter.get("/:id/workspaces", requireMembership, workspacesController.list);
organizationsRouter.post("/:id/workspaces", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(workspaceSchema), workspacesController.create);
organizationsRouter.get("/:id/workspaces/:workspaceId", requireMembership, workspacesController.get);
organizationsRouter.patch("/:id/workspaces/:workspaceId", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(workspaceSchema.partial()), workspacesController.update);
organizationsRouter.delete("/:id/workspaces/:workspaceId", requireMembership, requireRole("OWNER"), workspacesController.remove)
```

## 9. Technical decisions and why they were made

| Decision | Reason |
|---|---|
| `findFirst({ id, organizationId })` instead of `findUnique({ id })` | Looking up by id alone would find a workspace in **any** organization. Including the organization id makes the query tenant-safe (tested by the "org B's URL" test). |
| Delete restricted to OWNER | Deleting a workspace cascades to all its feedback, which is destructive (tested: ADMIN gets 403) |
| DTO mapping in the service | Controls exactly which fields leave the API |
| Routes nested in the organizations router | `requireMembership` already runs for `/:id`, and the URL nesting mirrors the data hierarchy |

## 10. Alternative approaches and trade-offs

| Alternative | Trade-off |
|---|---|
| Flat URL `/workspaces/:id` and derive the organization from the row | Shorter URLs, but membership has to be checked after loading the workspace, and it's easier to forget |
| `updateMany({ where: { id, organizationId } })` in one statement | Removes check-then-act, but returns a count, not the row |
| Soft delete (`deleted_at`) | Allows undo and audit; every query must filter deleted rows |

## 11. Failure scenarios and edge cases

| Scenario | Behaviour |
|---|---|
| Workspace id from another organization | 404 (tested) |
| Malformed workspace id | 404 (tested) |
| `PATCH` with `{}` | Passes validation, performs a no-op update, returns 200 |
| Workspace deleted between `getOrThrow` and `update` | Prisma throws "record not found" → 500. A tiny window, unlikely in practice. |
| **Delete while an ingestion job is queued or running** | Rows cascade away; the worker then fails with "Ingestion job not found", retries, and after the last attempt its `failed` handler tries to update a row that no longer exists. 🔍 That throws inside an async event handler. See [06-background-jobs.md](06-background-jobs.md#11-failure-scenarios-and-edge-cases). |
| Delete removes the database rows but not MinIO objects | CSV files under `workspaces/{id}/` are orphaned |
| `GET` workspace response | The message says `"Workspace updated"` (copy-paste slip in the controller) |

## 12. Security considerations

- ✅ Read access: any member. Writes: OWNER/ADMIN. Delete: OWNER only.
- ✅ The second URL id (`:workspaceId`) is always validated against the first (`:id`), the important IDOR defence for nested resources.
- ✅ Malformed ids return 404, not a database error.
- ⚠️ The workspace UUID regex is duplicated here and in two other files (`utils/uuid.ts`, `organization-access.ts`).

## 13. Testing approach

In [organizations.test.ts](../../apps/api/src/modules/organizations/organizations.test.ts), `describe("workspaces")`:
1. An owner creates and lists workspaces.
2. A non-member listing another tenant's workspaces → 404.
3. **Org A's workspace can't be reached through org B's URL** (GET, PATCH, DELETE all → 404).
4. A VIEWER can't create (403).
5. Only an OWNER can delete (ADMIN → 403, OWNER → 200).
6. A malformed workspace id → 404.

**Not tested:** PATCH success, cascade effects of delete.

## 14. Common interview questions

1. *How do you secure nested resources like `/orgs/:id/workspaces/:wsId`?* Check membership for `:id`, then load `:wsId` **filtered by** `:id`. Never trust that the second id belongs to the first.
2. *Why can only owners delete workspaces?* It's irreversible and destroys all the feedback under it.
3. *What happens to related data on delete?* Database cascades remove sources, jobs and feedback. Stored files and queued jobs aren't cleaned up yet.

## 15. Advanced follow-up questions

- *How would you make workspace deletion safe while jobs are running?* Mark the workspace `DELETING`, stop accepting uploads, cancel or wait for its jobs, delete objects by prefix in a background job, then delete the rows. Or soft-delete, and purge asynchronously.
- *Would you cache workspace lookups?* Not needed yet. It's a primary-key lookup with an extra filter.

## 16. Interview explanation (DRAFT: personalize before using)

> "Workspaces are the second level of tenancy: an organization has many workspaces, and every upload and feedback row belongs to one. They're a nested REST resource under the organization. The key implementation detail is the lookup: I never load a workspace by id alone. I always query by id *and* the organization id taken from the verified membership. So you can't reach another tenant's workspace by swapping the second id in the URL, and there's a test for exactly that. Delete is owner-only because it cascades to all feedback. A known gap: deleting a workspace doesn't yet clean up its stored files or in-flight jobs."
