create table if not exists gantt_projects (
    id varchar(120) primary key,
    revision bigint not null check (revision >= 1),
    baseline_version bigint
);

create table if not exists gantt_task_handoffs (
    project_id varchar(120) not null references gantt_projects(id),
    task_id varchar(120) not null,
    revision bigint not null,
    request_id varchar(36) not null,
    event_payload text not null,
    primary key (project_id, task_id, revision),
    unique (project_id, task_id, request_id)
);

create table if not exists gantt_task_criteria (
    project_id varchar(120) not null references gantt_projects(id),
    task_id varchar(120) not null,
    criterion_id varchar(36) not null,
    criterion text not null,
    primary key (project_id, task_id, criterion_id)
);

create table if not exists gantt_criterion_audit (
    event_id varchar(36) primary key,
    project_id varchar(120) not null references gantt_projects(id),
    task_id varchar(120) not null,
    criterion_id varchar(36) not null,
    actor varchar(254) not null,
    action varchar(40) not null,
    snapshot text not null,
    occurred_at timestamp with time zone not null default current_timestamp
);

create table if not exists github_project_repositories (
    project_id varchar(120) primary key references gantt_projects(id),
    installation_id bigint not null,
    repository_id bigint not null unique,
    full_name varchar(255) not null,
    workflow_id bigint not null,
    workflow_name varchar(255) not null
);

create table if not exists github_deliveries (
    delivery_id varchar(80) primary key,
    project_id varchar(120) not null references github_project_repositories(project_id),
    received_at timestamp with time zone not null default current_timestamp
);

alter table github_deliveries add column if not exists event_kind varchar(40);
alter table github_deliveries add column if not exists event_payload text;
alter table github_deliveries add column if not exists processing_status varchar(20) not null default 'processed';
alter table github_deliveries add column if not exists attempts integer not null default 0;
alter table github_deliveries add column if not exists next_attempt_at timestamp with time zone not null default current_timestamp;
alter table github_deliveries add column if not exists last_error text;
create index if not exists github_deliveries_queue on github_deliveries(processing_status, next_attempt_at);

create table if not exists github_project_activity (
    project_id varchar(120) not null references github_project_repositories(project_id),
    activity_id varchar(160) not null,
    activity_kind varchar(16) not null,
    revision_at timestamp with time zone not null,
    run_attempt integer not null default 1,
    task_id varchar(120),
    details text not null,
    primary key (project_id, activity_id)
);

create index if not exists github_activity_by_kind on github_project_activity(project_id, activity_kind, revision_at);

create table if not exists github_sync_state (
    project_id varchar(120) primary key references github_project_repositories(project_id),
    job_id varchar(36) not null,
    status varchar(16) not null,
    started_at timestamp with time zone not null,
    finished_at timestamp with time zone,
    pull_requests integer not null default 0,
    workflow_runs integer not null default 0,
    limited boolean not null default false,
    error text
);

create table if not exists github_gate_policies (
    project_id varchar(120) primary key references github_project_repositories(project_id) on delete cascade,
    approvals integer not null,
    required_jobs text not null
);

create table if not exists github_gate_publications (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    pull_number bigint not null,
    result text not null,
    primary key (project_id, pull_number)
);

create table if not exists github_sync_cursor (
    project_id varchar(120) primary key references github_project_repositories(project_id) on delete cascade,
    updated_through timestamp with time zone not null
);

alter table github_gate_policies add column if not exists minimum_coverage integer not null default 0;
alter table github_gate_policies add column if not exists require_ai boolean not null default false;

create table if not exists github_sync_history (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    job_id varchar(36) not null,
    status varchar(16) not null,
    started_at timestamp with time zone not null,
    finished_at timestamp with time zone not null,
    error text,
    primary key (project_id, job_id)
);

create table if not exists github_ci_evidence (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    run_id bigint not null,
    attempt integer not null,
    sha varchar(40) not null,
    artifact_id bigint not null,
    summary text not null,
    primary key (project_id, run_id, attempt, sha, artifact_id)
);

create table if not exists github_workflow_attempts (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    run_id bigint not null,
    attempt integer not null,
    activity text not null,
    primary key (project_id, run_id, attempt)
);

create table if not exists github_ai_policies (
    project_id varchar(120) primary key references github_project_repositories(project_id) on delete cascade,
    enabled boolean not null
);

create table if not exists github_ai_reviews (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    activity_id varchar(160) not null,
    sha varchar(40) not null,
    result text not null,
    primary key (project_id, activity_id, sha)
);

create table if not exists github_ai_finding_resolutions (
    project_id varchar(120) not null,
    activity_id varchar(160) not null,
    sha varchar(40) not null,
    finding_index integer not null,
    actor varchar(254) not null,
    reason text not null,
    resolved_at timestamp with time zone not null default current_timestamp,
    primary key (project_id, activity_id, sha, finding_index),
    foreign key (project_id, activity_id, sha) references github_ai_reviews(project_id, activity_id, sha) on delete cascade
);

alter table github_ai_finding_resolutions add column if not exists context_hash varchar(64) not null default '';

create table if not exists github_ai_review_history (
    project_id varchar(120) not null,
    activity_id varchar(160) not null,
    sha varchar(40) not null,
    context_hash varchar(64) not null,
    result text not null,
    primary key (project_id, activity_id, sha, context_hash)
);

create table if not exists github_pr_review_context (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    pull_number bigint not null,
    revision bigint not null,
    requirement text not null,
    standards text not null,
    changed_by varchar(254) not null,
    changed_at timestamp with time zone not null default current_timestamp,
    primary key (project_id, pull_number)
);

create table if not exists github_pr_heads (
    project_id varchar(120) not null references github_project_repositories(project_id),
    pull_number bigint not null,
    head_sha varchar(40) not null,
    primary key (project_id, pull_number, head_sha)
);

create table if not exists github_identity_links (
    subject varchar(254) primary key,
    github_user_id bigint not null unique,
    github_login varchar(80) not null
);

create table if not exists github_identity_states (
    state_hash varchar(64) primary key,
    project_id varchar(120) not null references gantt_projects(id) on delete cascade,
    subject varchar(254) not null,
    verifier varchar(64) not null,
    expires_at timestamp with time zone not null
);

create table if not exists github_pr_authors (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    pull_number bigint not null,
    github_user_id bigint not null,
    primary key (project_id, pull_number)
);

create table if not exists github_pr_reviews (
    project_id varchar(120) not null references github_project_repositories(project_id) on delete cascade,
    pull_number bigint not null,
    review_id bigint not null,
    reviewer_id bigint not null,
    reviewer_login varchar(80) not null,
    reviewer_type varchar(20) not null,
    head_sha varchar(40),
    decision varchar(24) not null,
    review_note text not null,
    dismissed boolean not null default false,
    submitted_at timestamp with time zone not null,
    primary key (project_id, pull_number, review_id)
);

create table if not exists gantt_alert_settings (
    project_id varchar(120) primary key references gantt_projects(id),
    timezone varchar(100) not null
);

create table if not exists gantt_members (
    project_id varchar(120) not null references gantt_projects(id),
    subject varchar(254) not null,
    role varchar(20) not null check (role in ('PM', 'DEVELOPER')),
    active boolean not null default true,
    primary key (project_id, subject)
);

create table if not exists gantt_tasks (
    project_id varchar(120) not null references gantt_projects(id),
    id varchar(120) not null,
    task_key varchar(40) not null,
    title text not null,
    assignee varchar(254),
    planned_start date,
    planned_finish date,
    frozen boolean not null default false,
    closed boolean not null default false,
    primary key (project_id, id),
    check ((planned_start is null and planned_finish is null) or
           (planned_start is not null and planned_finish is not null and planned_finish >= planned_start))
);

create table if not exists schedule_versions (
    project_id varchar(120) not null references gantt_projects(id),
    version_no bigint not null,
    source varchar(20) not null,
    approved_by varchar(254) not null,
    approved_at timestamp with time zone not null,
    primary key (project_id, version_no)
);

create table if not exists schedule_entries (
    project_id varchar(120) not null,
    version_no bigint not null,
    work_item_id varchar(120) not null,
    task_key varchar(40) not null,
    title text not null,
    start_on date not null,
    finish_on date not null,
    frozen boolean not null,
    primary key (project_id, version_no, work_item_id),
    foreign key (project_id, version_no) references schedule_versions(project_id, version_no)
);

create table if not exists gantt_audit (
    project_id varchar(120) not null,
    version_no bigint not null,
    work_item_id varchar(120) not null,
    actor varchar(254) not null,
    changed_at timestamp with time zone not null,
    old_start date,
    old_finish date,
    new_start date not null,
    new_finish date not null,
    primary key (project_id, version_no),
    foreign key (project_id, version_no) references schedule_versions(project_id, version_no)
);

create table if not exists gantt_archived_work_items (
    project_id varchar(120) not null,
    task_id varchar(120) not null,
    primary key (project_id, task_id),
    foreign key (project_id, task_id) references gantt_tasks(project_id, id)
);

create table if not exists gantt_version_forecasts (
    project_id varchar(120) not null,
    version_no bigint not null,
    planned_finish date,
    forecast_finish date,
    partial boolean not null,
    primary key (project_id, version_no),
    foreign key (project_id, version_no) references schedule_versions(project_id, version_no)
);

create table if not exists gantt_work_item_audit (
    project_id varchar(120) not null,
    version_no bigint not null,
    work_item_id varchar(120) not null,
    task_key varchar(40) not null,
    action varchar(20) not null check (action in ('ASSIGNMENT', 'ARCHIVE', 'RESTORE')),
    actor varchar(254) not null,
    changed_at timestamp with time zone not null,
    old_assignee varchar(254),
    new_assignee varchar(254),
    primary key (project_id, version_no, work_item_id, action),
    foreign key (project_id, version_no) references schedule_versions(project_id, version_no)
);

create table if not exists gantt_control_audit (
    project_id varchar(120) not null,
    revision bigint not null,
    version_no bigint not null,
    action varchar(20) not null check (action in ('FREEZE', 'UNFREEZE', 'SET_BASELINE')),
    work_item_id varchar(120),
    actor varchar(254) not null,
    changed_at timestamp with time zone not null,
    primary key (project_id, revision),
    foreign key (project_id, version_no) references schedule_versions(project_id, version_no)
);

create table if not exists gantt_milestones (
    project_id varchar(120) not null references gantt_projects(id),
    id varchar(120) not null,
    number bigint not null check (number >= 1),
    name varchar(160) not null,
    description text not null,
    due_date date not null,
    primary key (project_id, id),
    unique (project_id, number)
);

create table if not exists gantt_milestone_tasks (
    project_id varchar(120) not null,
    task_id varchar(120) not null,
    milestone_id varchar(120) not null,
    primary key (project_id, task_id),
    foreign key (project_id, task_id) references gantt_tasks(project_id, id),
    foreign key (project_id, milestone_id) references gantt_milestones(project_id, id)
);

create table if not exists gantt_work_item_context (
    project_id varchar(120) not null,
    task_id varchar(120) not null,
    work_item_type varchar(20) not null check (work_item_type in ('Task', 'Bug', 'Subtask')),
    sprint_name text,
    primary key (project_id, task_id),
    foreign key (project_id, task_id) references gantt_tasks(project_id, id)
);

alter table gantt_tasks alter column title set data type text;
alter table schedule_entries alter column title set data type text;

alter table gantt_work_item_context add column if not exists definition_kind varchar(8);

create table if not exists gantt_work_item_dependencies (
    project_id varchar(120) not null,
    task_id varchar(120) not null,
    predecessor_id varchar(120) not null,
    primary key (project_id, task_id, predecessor_id),
    foreign key (project_id, task_id) references gantt_tasks(project_id, id)
);

create table if not exists gantt_schedule_drafts (
    project_id varchar(120) not null references gantt_projects(id),
    actor varchar(254) not null,
    token varchar(36) not null,
    payload text not null,
    primary key (project_id, actor)
);

create table if not exists gantt_proposal_audit (
    project_id varchar(120) not null,
    version_no bigint not null,
    work_item_id varchar(120) not null,
    draft_token varchar(36) not null,
    actor varchar(254) not null,
    changed_at timestamp with time zone not null,
    old_start date,
    old_finish date,
    new_start date not null,
    new_finish date not null,
    primary key (project_id, version_no, work_item_id),
    foreign key (project_id, version_no) references schedule_versions(project_id, version_no)
);

create table if not exists gantt_proposal_apply_receipts (
    project_id varchar(120) not null references gantt_projects(id),
    actor varchar(254) not null,
    request_key varchar(36) not null,
    payload text not null,
    primary key (project_id, actor, request_key)
);

create table if not exists gantt_alert_inputs (
    project_id varchar(120) not null,
    task_id varchar(120) not null,
    due_date date,
    blocked_reason text,
    edited_at bigint,
    primary key (project_id, task_id),
    foreign key (project_id, task_id) references gantt_tasks(project_id, id)
);

create table if not exists gantt_alerts (
    project_id varchar(120) not null,
    id varchar(36) not null,
    task_id varchar(120) not null,
    kind varchar(12) not null check (kind in ('overdue', 'blocked')),
    episode integer not null,
    previous_id varchar(36),
    active boolean not null,
    alert_status varchar(20) not null check (alert_status in ('NEW','ACKNOWLEDGED','IN_PROGRESS','RESOLVED')),
    revision bigint not null,
    owner_subject varchar(254),
    detected_at timestamp with time zone not null,
    due_date date,
    overdue_days bigint,
    evidence text not null,
    primary key (project_id, id),
    unique (project_id, task_id, kind, episode),
    foreign key (project_id, task_id) references gantt_tasks(project_id, id),
    foreign key (project_id, previous_id) references gantt_alerts(project_id, id)
);

create table if not exists gantt_alert_events (
    project_id varchar(120) not null,
    alert_id varchar(36) not null,
    event_no bigint not null,
    alert_status varchar(20) not null,
    actor varchar(254) not null,
    owner_subject varchar(254) not null,
    occurred_at timestamp with time zone not null,
    note varchar(500) not null,
    primary key (project_id, alert_id, event_no),
    foreign key (project_id, alert_id) references gantt_alerts(project_id, id)
);

create table if not exists gantt_client_members (
    project_id varchar(120) not null references gantt_projects(id),
    subject varchar(254) not null,
    active boolean not null default true,
    primary key (project_id, subject)
);

create table if not exists gantt_milestone_reviews (
    project_id varchar(120) not null,
    milestone_id varchar(120) not null,
    event_no bigint not null,
    status varchar(20) not null check (status in ('PENDING_REVIEW', 'ACCEPTED', 'CHANGES_REQUESTED')),
    actor varchar(254) not null,
    occurred_at timestamp with time zone not null,
    comment text not null,
    publication text,
    primary key (project_id, milestone_id, event_no),
    foreign key (project_id, milestone_id) references gantt_milestones(project_id, id)
);

create table if not exists gantt_milestone_review_keys (
    project_id varchar(120) not null,
    milestone_id varchar(120) not null,
    actor varchar(254) not null,
    request_key varchar(36) not null,
    event_no bigint not null,
    primary key (project_id, milestone_id, actor, request_key),
    foreign key (project_id, milestone_id, event_no) references gantt_milestone_reviews(project_id, milestone_id, event_no)
);
create table if not exists project_reports (
    project_id varchar(120) not null references gantt_projects(id),
    id uuid not null,
    report_type varchar(12) not null check (report_type in ('daily', 'weekly', 'sprint')),
    period_start date not null,
    period_end date not null check (period_end >= period_start),
    status varchar(12) not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'PUBLISHED')),
    revision bigint not null default 1 check (revision >= 1),
    content text not null,
    visible_to_client boolean not null default false,
    client_summary text,
    created_by varchar(254) not null,
    created_at timestamp with time zone not null default current_timestamp,
    updated_at timestamp with time zone not null default current_timestamp,
    approved_by varchar(254),
    approved_at timestamp with time zone,
    published_by varchar(254),
    published_at timestamp with time zone,
    primary key (project_id, id),
    check (not visible_to_client or (status = 'PUBLISHED' and client_summary is not null))
);
alter table project_reports add column if not exists client_forecast text;
