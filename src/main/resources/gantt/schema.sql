create table if not exists gantt_projects (
    id varchar(120) primary key,
    revision bigint not null check (revision >= 1),
    baseline_version bigint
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
