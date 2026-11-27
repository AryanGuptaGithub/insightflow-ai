# ADR 0001: Defer Row-Level Security to Phase 6

Status: accepted

## Context
The spec asks for PostgreSQL RLS as an extra tenant-isolation layer.
Today isolation is enforced in the application: requireMembership
middleware and every query filtered by organizationId.

## Decision
Implement RLS in Phase 6, after the feedback tables exist.

## Consequences
- Faster progress on ingestion and AI features.
- Isolation depends on application code until then; cross-tenant tests
  cover it.
- RLS will need a per-request session variable (app.organization_id)
  and a non-superuser database role, applied across all repositories.