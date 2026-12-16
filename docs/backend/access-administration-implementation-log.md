# Technical Implementation Log: Access Control & Account Administration (Items 5 & 6)

## Branch: `feature/access-control-admin` (Delivery Plan: `codex/m1-access-admin`)
- **Scope**: Items 5 & 6 in `docs/backend/delivery-plan.md` and DevSphere Specification v1.1 Part H.
- **Key Modules**:
  1. `AccessPolicy`: Central access policy service enforcing active verified user, active session, workspace scope, project scope, unrevoked roles, default-deny with zero positive caching.
  2. `ProjectRole`: Enum supporting `PM`, `DEVELOPER`, `CLIENT`, `VIEWER`.
  3. `WorkspaceScope` & `ProjectScope`: Immutable scoped records.
  4. `SessionSecurityConfiguration`: Matchers for `/api/v1/admin/**` requiring `hasRole("ADMIN")` with Bearer auth, cookie CSRF exemption for admin PATCH, standardized RFC 7807 problem details (`AUTH_INVALID` 401, `ACCESS_DENIED` 403).
  5. `AccountAdministrationService`:
     - Bounded pagination (page 0..10000, size 1..100).
     - Escaped SQL LIKE search using `ESCAPE '!'`.
     - Deterministic ASCII sorting with `COLLATE "C"` and tie-breaking by `id`.
     - Transaction-level lock `pg_advisory_xact_lock(1005001)` and deterministic row-level locks `SELECT ... FOR UPDATE`.
     - Optimistic concurrency guard with `CONCURRENT_ACCOUNT_CHANGE` (409 Conflict).
     - Safeguard preventing deactivation/locking of last active admin (`LAST_ACTIVE_ADMIN`).
     - Session revocation on `ON_HOLD` / `BANNED`.
     - Session actor tracking via `SET LOCAL devsphere.actor_id = ?`.
     - Sanitized audit logging with maximum 31-day search range.
  6. `AccountAdministrationController`: Endpoints `GET /api/v1/admin/users`, `PATCH /api/v1/admin/users/{userId}/status`, `GET /api/v1/admin/audit-logs`.
  7. `access-administration.openapi.yaml`: Complete OpenAPI 3.1 contract.

## Test & Verification Results:
- `python3 -m unittest discover -s tests/ai -v`: 35/35 passed (100%).
- `./mvnw verify`: 200/200 tests passed, 0 failures, 0 errors, 0 skipped.
- Frontend unit tests: 12/12 passed.
- Frontend lint: 0 warnings, 0 errors.
- Frontend build: Completed in 464ms, 11 static routes.
- Frontend E2E: 12/12 passed (Chromium desktop & mobile).

## Project profiles and platform inventory

- Migration V012 adds PO, QA, BA, and Scrum Master, plus a custom position name attached to an invitation and its accepted role grant. Project Members keeps grant and revoke actions scoped to each individual role. PM assignment still uses its dedicated workflow. After the transfer commits, the outgoing PM’s realtime connections for that Workspace close and must reauthorize on reconnect.
- Client controls cover internal REST routes, chat and realtime scope, rosters, report content, attachment visibility, and the public client portal. The portal now submits Change Requests and downloads published PDF and XLSX exports.
- The dark Admin console includes a platform resource inventory, charts grouped by delivery and operations, backup checking, failed job retry, and webhook recovery. Counts and workspace metadata are served through a System Admin endpoint with no-store caching.
- Design follows the workspace and project navigation already merged from KieuTien at `36c826d`. The authorization baseline is DevSphere Feature v1.1, with the extra project profiles requested for this implementation.

For the Admin browser component matrix, run `node frontend/tests/admin-console-browser.mjs` against a locally running frontend built with `NEXT_PUBLIC_AUTH_MOCK=false`. The script uses fixture API responses and checks the overview, chart ranges, tenant inventory, user actions, audit filtering, operations and webhook recovery, AI usage, keyboard focus, and access denial. Use `ADMIN_TEST_ORIGIN` to select a different local port.

### Verification on 16 December 2026

- JDK 27 Maven verify passed all 1,084 tests with zero skipped. The serial run kept the performance thresholds and checked the V012 migration, backup restore, and PM transfer using database time in its fixture.
- Frontend unit tests passed 127/127 with zero skipped. ESLint and the production Next.js build passed.
- Playwright covered all 178 desktop and mobile scenarios. The parallel run passed 176 cases. A serial recheck passed the two cases that timed out in the parallel run.
- Component browser checks passed for the Admin console and for Owner, QA, PO, Scrum Master, and Client workflows. The main browser suite and component checks use fixtures.
- A separate Chromium run used a real API, PostgreSQL, and password authentication. It accepted a named QA invitation, checked project permissions, reviewed a milestone, submitted a Change Request, downloaded the public PDF and XLSX, and compared Admin inventory with the API.
