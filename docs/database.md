# DevSphere PostgreSQL 18.7 Database Reference

This document is the canonical v1.0 schema and integrity reference for DevSphere on **PostgreSQL 18.7**.
The generated [Data Dictionary](database/data-dictionary.md), [ERD Gallery](database/index.html), and [Schema Catalog](database/schema-catalog.json) cover the 36-table baseline. The `V011` migration defines the JDBC-backed `project_invitations` table.

---

## 1. Schema Summary & Domain Grouping (37 Base Tables)

The current schema has **37 domain tables** plus the technical `flyway_schema_history` table. The baseline below maps to 36 JPA entities. Project invitation persistence uses JDBC and stores the project scope, recipient email, invitation status, and current mail job reference in `project_invitations`.

| Domain Group | Scope | Baseline Tables (36 Total) | Count |
|---|---|---|---:|
| **A2: Identity, Sessions & Workspace Access** | Authentication, OAuth2 PKCE links, OTP/recovery tokens, refresh-rotation sessions, workspaces, workspace members, invitations | `users`, `oauth_accounts`, `auth_tokens`, `auth_sessions`, `workspaces`, `workspace_members`, `workspace_invitations` | **7** |
| **A3: Projects, Multi-Role Governance & Scrum Backlog** | Single-project-per-workspace governance, project membership, multi-role grants, versioned requirements, sprints, milestones, backlog DAG, acceptance criteria | `projects`, `project_members`, `project_member_roles`, `requirements`, `requirement_versions`, `sprints`, `milestones`, `work_items`, `work_item_dependencies`, `acceptance_criteria` | **10** |
| **A4: Resource Capacity, CP-SAT Proposals & Baselines** | GiST capacity calendars, two-phase solver proposals, immutable approved baselines, schedule entries | `developer_capacity`, `plan_proposals`, `schedule_versions`, `schedule_entries` | **4** |
| **A5: GitHub Integration & Evidence-Gated Code Quality** | GitHub App repositories, deduplicated webhook inbox, synced PR/commit activities, CI runs, author-independent code reviews | `github_repositories`, `github_events`, `github_activities`, `ci_runs`, `code_reviews` | **5** |
| **A6: Monitoring, Collaboration, Storage, AI & Operations** | Control Tower alerts, scoped chat channels/members/messages, in-app notifications, client-quarantined reports, S3 attachments, AI jobs, append-only audit trail, transactional outbox | `alerts`, `chat_channels`, `chat_channel_members`, `chat_messages`, `notifications`, `reports`, `attachments`, `ai_jobs`, `audit_logs`, `background_jobs` | **10** |

### SQL Views (`V006`)
- `current_pr_reviews`: Joins `code_reviews`, `github_activities (kind='PULL_REQUEST')`, `projects`, and `ai_jobs` so only reviews matching the active `pr_head_sha`, current `projects.version` (`context_version`), and valid AI validation (when `reviewer_kind='AI'`) count as current quality-gate evidence.
- `client_published_reports`: Projects client-safe `reports` where `status = 'PUBLISHED' AND visible_to_client = true`.

---

## 2. Flyway Migration Lineage (`V001..V011`)

Schema changes are strictly managed via Flyway SQL migrations under `src/main/resources/db/migration/` (`spring.jpa.hibernate.ddl-auto=validate`).

| Migration | Summary |
|---|---|
| `V001__identity_and_workspaces.sql` | Enables `citext`, `btree_gist`, and `pgcrypto`; creates `users`, `oauth_accounts`, `auth_tokens`, `auth_sessions`, `workspaces`, `workspace_members`, `workspace_invitations`. |
| `V002__projects_scrum_and_multiple_roles.sql` | Creates `projects` (unique per `workspace_id`), `project_members`, `project_member_roles` (one active PM per project), `requirements`, `requirement_versions`, `sprints` (one active sprint per project), `milestones`, `work_items`, `work_item_dependencies`, `acceptance_criteria`. |
| `V003__capacity_proposals_and_schedule.sql` | Creates `developer_capacity` (with `EXCLUDE USING gist` over `daterange(effective_from, effective_to, '[)')`), `plan_proposals`, `schedule_versions`, `schedule_entries`. |
| `V004__github_and_code_quality.sql` | Creates `github_repositories`, `github_events`, `github_activities`, `ci_runs`, `code_reviews`. |
| `V005__collaboration_ai_and_operations.sql` | Creates `alerts` (partial unique `uq_open_alert_fingerprint`), `chat_channels`, `chat_channel_members`, `chat_messages`, `notifications`, `reports`, `attachments`, `ai_jobs`, `audit_logs`, `background_jobs`. |
| `V006__tenant_integrity_and_workflow_guards.sql` | Installs composite tenant FKs, recursive JSONB secret checks (`ds_json_has_secret`), automatic audit triggers (`ds_audit_change` + `ds_audit_redact`), `projects.version` revision propagation, workflow/immutability triggers, PM transfer functions (`ds_propose_pm_assignment`, `ds_accept_pm_assignment`), and views. |
| `V007__queue_email_verification.sql` | Adds `AUTH_VERIFY_EMAIL` job kind constraint and verification token lookup index on `auth_tokens`. |
| `V008__track_auth_session_rotation.sql` | Adds `rotated_at` column to `auth_sessions` and immutable rotation trigger `auth_session_rotation_immutable`. |
| `V009__queue_password_recovery.sql` | Extends `auth_tokens` purpose and `background_jobs.job_kind` (`AUTH_RESET_PASSWORD`) with single-use grant digest indexing. |
| `V010__unique_schedule_version_proposal.sql` | Enforces `UNIQUE (project_id, proposal_id)` on `schedule_versions` to prevent duplicate baseline application. |
| `V011__project_invitations.sql` | Adds `project_invitations` and the `PROJECT_INVITATION_EMAIL` job kind, with scoped foreign keys and at most one pending invitation per project and email address. |

---

## 3. Composite Multi-Tenant Foreign Keys & Isolation

To prevent cross-workspace and cross-project IDOR/reference mixing even at the SQL layer, `V006` pairs parent unique keys (`UNIQUE (workspace_id, id)` and `UNIQUE (project_id, id)`) with composite tenant-scoped foreign keys (`fk_*_scope`):
- **Workspace -> Project -> Member/Channel**: `project_members(workspace_id, user_id)` references `workspace_members(workspace_id, user_id)`; `chat_channels` and `attachments` bind `(workspace_id, project_id)` to `projects(workspace_id, id)`.
- **Project-Scoped Entities**: `work_items` references `requirements(project_id, id)`, `sprints(project_id, id)`, `milestones(project_id, id)`, and parent `work_items(project_id, id)`; `work_item_dependencies` binds both `predecessor_id` and `successor_id` to `(project_id, id)`; `schedule_entries`, `plan_proposals`, `github_activities`, `ci_runs`, `code_reviews`, `alerts`, `reports`, and `ai_jobs` all carry composite `(project_id, ...)` foreign keys.
- **Immutable Tenant Pointers**: `a_identity_stable` (`ds_stable_identity()`) prevents mutating `id`, `workspace_id`, `project_id`, `user_id`, or `channel_id` after row creation across tenant-owned tables.

---

## 4. Native PostgreSQL Triggers & Guards (`V006` & `V008`)

| Trigger / Function | Target Table(s) | Enforced Business / Security Invariant |
|---|---|---|
| `project_activation` (`ds_project_activation`) | `projects` | Blocks `PLANNING`/`ON_HOLD` -> `ACTIVE` without non-blank `objective`, `planned_start`, valid IANA `timezone`, >= 1 non-deleted work item, and exactly 1 active PM. |
| `user_lock` (`ds_user_lock`) | `users` | When `status` transitions to `LOCKED`, revokes active `auth_sessions` and transitions any `ACTIVE` projects where the user is active PM to `ON_HOLD` (`Part H5`). |
| `workspace_member_removal` (`ds_workspace_member_removal`) | `workspace_members` | Removing a workspace member cascades revocation of `project_members`, `project_member_roles`, and `chat_channel_members`. |
| `dependency_dag` (`ds_dependency_dag`) | `work_item_dependencies` | Runs recursive CTE cycle detection under `ds_project_write_lock()` to reject cycles (`SQLSTATE 23514`). |
| `work_item_guard` / `done_scope` / `work_item_key` | `work_items` | Enforces sequential `item_key` numbering, `TO_DO -> IN_PROGRESS -> IN_REVIEW -> DONE` transitions, PM acceptance for `DONE`, and freezes `DONE` scope. |
| `review_evidence` (`ds_review_evidence`) | `code_reviews` | Enforces PR `head_sha` alignment, `AI` review `ai_jobs` validation, and for `HUMAN` PR `PASS` requires a linked `oauth_accounts (provider='GITHUB')` identity distinct from the PR author. |
| `milestone_acceptance` (`ds_milestone_acceptance`) | `milestones` | Blocks `ACCEPTED` status unless `published_to_client = true` and `accepted_by` holds an active `CLIENT` role. |
| `report_approval` (`ds_report_approval`) | `reports` | Requires `ai_jobs (status='SUCCESS', validation_status='VALID')` when publishing an AI-backed report and freezes published reports from content alteration. |
| `proposal_guard` / `proposal_document` / `deadline_guard` | `plan_proposals`, `projects` | Validates two-phase CP-SAT proposal documents, blocks negative estimates or cycles, enforces independent `CLIENT` deadline consent, and guards `projects.committed_deadline`. |
| `schedule_freeze` / `immutable_schedule_*` | `schedule_versions`, `schedule_entries` | Freezes `DONE` work item schedule entries across new baselines and makes `schedule_versions` / `schedule_entries` append-only. |
| `immutable_approved_requirement` | `requirement_versions` | Prevents UPDATE/DELETE once `approved_at IS NOT NULL`. |
| `sprint_close` (`ds_sprint_close`) | `sprints` | Captures closed sprint metrics snapshot and returns non-`DONE` items back to backlog (`sprint_id = NULL`). |
| `capacity_calendar` (`ds_capacity_calendar`) | `developer_capacity` | Validates skill uniqueness/levels (`1..5`) and non-overlapping `weekly_slots` / `time_off` windows alongside the GiST range exclusion constraint. |
| `channel_member_scope` / `message_scope` (`ds_chat_scope`) | `chat_channel_members`, `chat_messages` | Blocks `CLIENT`-only members from internal channels (`TEAM`, `TASK`, `PROJECT`, `PRIVATE`), verifies `CLIENT_PM` role boundaries, and enforces reply channel integrity. |
| `attachment_scope` (`ds_attachment_scope`) | `attachments` | Ensures exactly one owner foreign key (`num_nonnulls(...) = 1`) matching `kind`, and blocks `CLIENT_SHARED` visibility unless `scan_status = 'CLEAN'`. |
| `audit_change` / `immutable_audit` | Audited domain tables / `audit_logs` | Appends actor-bound (`devsphere.actor_id`) redacted snapshots (`ds_audit_redact` strips `password_hash`, `token_hash`, `refresh_hash`, `email`, `ip`, `user_agent`) and makes `audit_logs` strictly append-only. |
| `ck_no_secret_*` (`ds_json_has_secret`) | All `jsonb` columns | Recursively rejects JSONB objects/arrays containing plaintext credential/secret keys (`password`, `apiKey`, `secret`, `token`, `privateKey`, etc.). |
| `auth_session_rotation_immutable` (`V008`) | `auth_sessions` | Locks `rotated_at` once set so refresh token rotation is atomic and irreversible. |

---

## 5. Runtime Privilege Separation (`devsphere_app`)

DevSphere separates schema ownership from runtime DML execution:
1. **Bootstrap (`infra/postgres/runtime-role.sql`)**: Creates the non-superuser, non-owner `devsphere_app` role on PostgreSQL container initialization.
2. **Flyway Callback (`RuntimeRolePrivileges`)**: Re-applies least-privilege grants after every `migrate` run:
   - **Denied**: `CREATE` on schema `public`, `DDL`, `TRUNCATE`, `SELECT` on `flyway_schema_history`, and `UPDATE`/`DELETE`/`TRUNCATE` on `audit_logs`, `schedule_versions`, and `schedule_entries`.
   - **Allowed**: Standard `SELECT, INSERT, UPDATE, DELETE` on mutable operational tables and `INSERT`/`SELECT` on append-only tables (`audit_logs`, `schedule_versions`, `schedule_entries`).
3. **Production Migration Governance**: Database migrations run with dedicated migration credentials (`MIGRATION_PASSWORD`) while the running JVM connects using `devsphere_app` (`DATABASE_USER` / `DATABASE_PASSWORD`).
