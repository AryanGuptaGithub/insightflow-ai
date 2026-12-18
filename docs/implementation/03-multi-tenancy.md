# 03: Multi-Tenancy (Organizations, Members, Roles)

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** ✅ Organizations (create, list, get), membership and role rules, and tenant isolation are implemented and tested (13 tests). 🟡 Gaps: no update/delete organization, malformed `:userId` → 500 (verified bug), unique-constraint races → 500, Row-Level Security deferred ([ADR 0001](../adr/0001-defer-rls.md)).
>
> Background reading: [concepts/multi-tenant-architecture.md](../concepts/multi-tenant-architecture.md)

## 1. What problem does this feature solve?

Several companies ("tenants") use the same deployment and the same database. Company A must **never** see or change company B's data. Inside one company, people need different permission levels: an intern shouldn't be able to delete workspaces.

## 2. Why is this feature needed?

It's the core promise of a B2B SaaS product. One missing filter can leak another customer's feedback, a serious security incident. Everything built later (ingestion, AI analysis, dashboards) is scoped by organization and workspace.

## 3. Fundamental concepts (beginner level)

- **Tenant:** one customer account. Here, an **organization**.
- **Shared-database, shared-schema tenancy:** all tenants' rows live in the same tables, told apart by a tenant id column (`organization_id`, or `workspace_id` underneath it). The cheapest model to run, and the one used here.
- **Authentication vs authorization:** authentication = *who are you?* (JWT). Authorization = *are you allowed to do this?* (membership + role).
- **RBAC (Role-Based Access Control):** permissions attach to roles (OWNER, ADMIN, MEMBER, VIEWER), and users get roles.
- **IDOR (Insecure Direct Object Reference):** the classic multi-tenant bug, where changing an id in the URL gives access to someone else's object. Prevented by always checking that the object belongs to the caller's tenant.
- **404 instead of 403 for other tenants:** a 403 says "this exists, but you can't have it", which leaks that it exists. A 404 reveals nothing.

## 4. How it works in InsightFlow AI

- Creating an organization makes the creator its **OWNER**, in the same database write.
- A user can belong to many organizations, each with one role (`UNIQUE(user_id, organization_id)`).
- Every URL with `/organizations/:id` goes through `requireMembership`, which does three things:
  1. checks that `:id` is a UUID,
  2. loads the caller's membership,
  3. returns 404 if there is none.
- `requireRole(...)` then checks the role for write operations.
- The service layer enforces the finer **ownership rules**: only an owner can create or demote owners, and there must always be at least one owner.

**Permission matrix (verified from the routes and services):**

| Action | OWNER | ADMIN | MEMBER | VIEWER |
|---|:-:|:-:|:-:|:-:|
| View organization, members, workspaces, ingestion jobs | ✅ | ✅ | ✅ | ✅ |
| Add a member (as ADMIN, MEMBER or VIEWER) | ✅ | ✅ | ❌ | ❌ |
| Change a non-owner's role (not to OWNER) | ✅ | ✅ | ❌ | ❌ |
| Grant OWNER, or change an owner's role | ✅ | ❌ | ❌ | ❌ |
| Remove another non-owner member | ✅ | ✅ | ❌ | ❌ |
| Remove another owner | ✅ | ❌ | ❌ | ❌ |
| Leave the organization (remove self) | ✅ if not the last owner | ✅ | ✅ | ✅ |
| Create or rename a workspace | ✅ | ✅ | ❌ | ❌ |
| Delete a workspace | ✅ | ❌ | ❌ | ❌ |
| Preview/upload CSV, retry a failed job | ✅ | ✅ | ✅ | ❌ |
| Update or delete the organization itself | ❌ no endpoint exists | | | |

## 5. Actual source file paths

| File | Role |
|---|---|
| [organizations.routes.ts](../../apps/api/src/modules/organizations/organizations.routes.ts) | All routes under `/organizations`, including workspace and ingestion routes |
| [organizations.controller.ts](../../apps/api/src/modules/organizations/organizations.controller.ts) | HTTP shaping |
| [organizations.service.ts](../../apps/api/src/modules/organizations/organizations.service.ts) | Slugs, owner rules, member rules |
| [organizations.repository.ts](../../apps/api/src/modules/organizations/organizations.repository.ts) | Prisma queries |
| [middleware/organization-access.ts](../../apps/api/src/middleware/organization-access.ts) | `requireMembership` |
| [middleware/require-role.ts](../../apps/api/src/middleware/require-role.ts) | `requireRole` |
| [types/express.d.ts](../../apps/api/src/types/express.d.ts) | Adds `organizationId` and `memberRole` to `Request` |
| [packages/shared/src/organisation.ts](../../packages/shared/src/organisation.ts) | `createOrganizationSchema`, `addMemberSchema`, `updateMemberRoleSchema`, `workspaceSchema` |
| [docs/adr/0001-defer-rls.md](../adr/0001-defer-rls.md) | Decision to defer database-level RLS |
| [organizations.test.ts](../../apps/api/src/modules/organizations/organizations.test.ts) | Tests |

## 6. Important functions and responsibilities

| Function | Responsibility |
|---|---|
| `requireMembership` | Turns the URL's `:id` into a trusted `req.organizationId` + `req.memberRole`, or a 404 |
| `requireRole(...allowed)` | A middleware factory that returns 403 unless `req.memberRole` is in `allowed` |
| `slugify` / `uniqueSlug` | `"Acme Inc"` → `acme-inc`. If it's taken, append 6 random hex characters. |
| `organizationsRepository.createWithOwner` | Creates the organization and the OWNER membership in **one nested write** (atomic) |
| `organizationsService.changeRole` | Owner-only rules plus last-owner protection |
| `organizationsService.removeMember` | Self-removal, admin/owner rules, last-owner protection |
| `countOwners` | Used by the last-owner checks |

## 7. Step-by-step execution flow

**`GET /api/v1/organizations/:id/members` by user B for org A:**
1. `authenticate` → `req.userId = B`.
2. `requireMembership`: `:id` is a valid UUID → `findMembership(B, A)` → **null** → `next(notFound("Organization not found"))`.
3. `errorHandler` → `404 { success:false, message:"Organization not found", error:{code:"NOT_FOUND"} }`.

B gets the **same** answer as for an organization id that doesn't exist at all, and the same answer as for `not-a-uuid` (tested).

**`PATCH /organizations/:id/members/:userId` with `{ role: "ADMIN" }` by the only owner, targeting themselves:**
1. authenticate → requireMembership (role OWNER) → requireRole("OWNER","ADMIN") passes → validateBody(updateMemberRoleSchema).
2. `changeRole`: the target is an owner and the new role isn't OWNER → `countOwners` is 1 → **409 `LAST OWNER`**.

## 8. Important code snippets

**Membership check** ([organization-access.ts](../../apps/api/src/middleware/organization-access.ts)):

```ts
export async function requireMembership(req: Request, _res: Response, next: NextFunction): Promise<void>{
    const id = String(req.params["id"]);
    if(!UUID.test(id)){
        next(notFound("Organization not found"));
        return;
    }
    const membership = await organizationsRepository.findMembership(req.userId!, id);
    if(!membership){
        next(notFound("Organization not found"));
        return;
    }
    req.organizationId = id;
    req.memberRole = membership.role;
    next();
}
```

**Role gate** ([require-role.ts](../../apps/api/src/middleware/require-role.ts)):

```ts
export const requireRole = (...allowed: Role[]) => (req: Request, _res: Response, next: NextFunction): void => {
    if(!req.memberRole || !allowed.includes(req.memberRole)){
        next(forbidden());
        return;
    }
    next();
};
```

**Owner rules** (excerpt from `changeRole` in [organizations.service.ts](../../apps/api/src/modules/organizations/organizations.service.ts)):

```ts
const target = await organizationsRepository.findMembership(targetUserId, organizationId);
if(!target) throw notFound("Member not found");
if((target.role === "OWNER" || role === "OWNER") && actorRole !== "OWNER"){
    throw forbidden("Only an owner can change owner roles");
}
if(target.role === "OWNER" && role !== "OWNER"){
    if((await organizationsRepository.countOwners(organizationId)) <= 1){
        throw new AppError(409, "LAST OWNER", "An organization must keep at least one owner");
    }
}
```

**Atomic create with owner** ([organizations.repository.ts](../../apps/api/src/modules/organizations/organizations.repository.ts)):

```ts
createWithOwner: (data: { name: string; slug: string; userId: string }) =>
    prisma.organization.create({
        data:{
            name: data.name,
            slug: data.slug,
            members: { create: { userId: data.userId, role: "OWNER" } },
        },
    }),
```

## 9. Technical decisions and why they were made

| Decision | Reason |
|---|---|
| 404 (not 403) for non-members and malformed ids | Don't reveal that another tenant's organization exists (tested) |
| Validate the UUID before querying | Prevents the database error an invalid UUID would cause, and keeps the 404 uniform |
| Membership loaded in middleware, then trusted downstream | One place decides tenant access; controllers use `req.organizationId`, never the raw URL value |
| Owner rules in the service, not in routes | They depend on the *target's* role and the owner count, which only the service knows |
| `addMemberSchema` excludes OWNER | Ownership is granted through an explicit role change, by an owner (tested: 422) |
| RLS deferred to Phase 6 | **Documented in [ADR 0001](../adr/0001-defer-rls.md):** faster progress now; cross-tenant tests cover the risk until then |

## 10. Alternative approaches and trade-offs

| Approach | Trade-off |
|---|---|
| **PostgreSQL Row-Level Security** (planned) | The database itself filters rows, so a forgotten `WHERE` can't leak data. Needs a per-request session variable and a non-superuser role (as the ADR notes). |
| Schema per tenant | Stronger isolation; migrations multiply per tenant |
| Database per tenant | Strongest isolation and per-tenant backups; expensive and operationally heavy |
| ABAC / policy engine (e.g. CASL, OPA) | Finer rules ("can edit only own uploads"); more complexity than four fixed roles need |
| Tenant from a subdomain or header | Tidier URLs. The id in the path (`/organizations/:id`) keeps it explicit and easy to test. |

## 11. Failure scenarios and edge cases

| Scenario | Behaviour |
|---|---|
| Malformed `:userId` on PATCH/DELETE `/members/:userId` | **500 INTERNAL_ERROR** (verified with a probe). `:userId` isn't UUID-checked, and PostgreSQL rejects it. Every other id is checked. |
| Two concurrent "add member" calls for the same user | Both pass the existence check; the second insert violates the unique index → 500 instead of 409 |
| Two organizations created with the same name at the same moment | Both see the slug as free; the second violates `UNIQUE(slug)` → 500 |
| Suffixed slug collides | The random 6-hex suffix isn't re-checked. Very unlikely, but it would also be a 500. |
| Two owners demote each other at the same moment | 🔍 Each sees `countOwners = 2` and proceeds, which could leave **zero owners**. No transaction or lock protects the check. |
| ADMIN adds another ADMIN | Allowed. The `actorRole` parameter of `addMember` is unused, so there's no rule limiting it (a product decision to make). |
| Error code `"LAST OWNER"` | Contains a space, unlike every other code (`EMAIL_TAKEN`, `NOT_FOUND`) |

## 12. Security considerations

- ✅ Every tenant-scoped route is behind `authenticate` (`organizationsRouter.use(authenticate)`).
- ✅ Cross-tenant access returns 404, for both nonexistent and malformed ids (tested).
- ✅ Child resources (workspaces, jobs) are always looked up *with* their parent filter (`findFirst({ id, organizationId })`), which prevents IDOR through the second id in the URL (tested: "cannot reach org A's workspace through org B's URL").
- ⚠️ Isolation lives in application code only. One future query without a tenant filter could leak data. RLS (Phase 6) is the safety net.
- ⚠️ The membership is re-read from the database on every request. Good for correctness (role changes apply immediately); it's an extra query per request.

## 13. Testing approach

[organizations.test.ts](../../apps/api/src/modules/organizations/organizations.test.ts) (19 tests; 13 are about organizations and members, 6 about workspaces):

- **Organizations:** auth required; creator becomes OWNER with slug `acme-inc`; lists only the caller's organizations; same name → different slugs.
- **Access:** members can read; another tenant gets 404; nonexistent and malformed ids get the **same** 404 message.
- **Members:** owner adds a member and the list shows 2; duplicate add → 409; MEMBER can't add (403); a non-member listing members → 404; the last owner can't be demoted (409) or removed (409); VIEWER can be added, OWNER can't be added (422).

**Not tested:** admin/owner interplay beyond the last-owner case, leaving an organization as a non-owner, malformed `:userId`, concurrency.

## 14. Common interview questions

1. *How do you stop tenant A from reading tenant B's data?* Membership middleware on every organization route, plus every query filtered by the tenant id, plus 404 for anything outside the caller's tenant, plus tests that try cross-tenant access.
2. *Why return 404 instead of 403?* So attackers can't probe which ids exist.
3. *How are roles enforced?* A middleware factory `requireRole(...)` for coarse rules; the service layer for rules that depend on data (target role, owner count).
4. *What's the last-owner rule, and why?* An organization with no owner can't be administered, so demoting or removing the last owner is refused with 409.

## 15. Advanced follow-up questions

- *How would you add RLS without rewriting every query?* Create a non-superuser database role. Enable RLS policies like `USING (organization_id = current_setting('app.organization_id')::uuid)`. In each request, open a transaction and `SET LOCAL app.organization_id = …` before queries. Workspace-scoped tables need the policy through their workspace's organization. This is the plan sketched in ADR 0001.
- *Fix the two-owners race.* Lock the organization's owner rows (`SELECT … FOR UPDATE`) inside a transaction, re-count, then update; or use SERIALIZABLE isolation and retry on conflict.
- *How would you scale the membership lookup?* It's one indexed query on a unique index, cheap. If needed, cache memberships briefly in Redis and invalidate on role changes. Note the trade-off: a cached role can be stale.
- *What about a user who is in 50 organizations?* Nothing changes per request, because the organization id comes from the URL.

## 16. Interview explanation (DRAFT: personalize before using)

> "The product is multi-tenant: an organization is the tenant, and users join organizations with one of four roles. Every route under `/organizations/:id` goes through a membership middleware. It validates the id, loads the caller's membership and attaches the organization id and role to the request. Downstream code only uses that trusted value. Anything the caller isn't a member of returns 404, not 403, so we don't reveal which ids exist. A small `requireRole` middleware handles coarse permissions, and the service enforces ownership rules like 'only owners manage owners' and 'there must always be one owner'. Isolation is in application code for now, and tests try to cross tenants. We decided in an ADR to add Postgres Row-Level Security in the hardening phase."
