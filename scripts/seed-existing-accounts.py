#!/usr/bin/env python3
"""
Idempotent Showcase Seeder for EXISTING DevSphere Accounts & Workspaces.

Enriches the existing workspaces (`my-team` / DEV and `devsphere-core` / DSP) and existing
user accounts without creating any synthetic user accounts.

Usage:
  python3 scripts/seed-existing-accounts.py [--container Devphere-DB]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys

# Existing Users
U_PM_DEV = "4c998deb-aebc-41ad-8c27-7a27fefb98ca"      # tranthanhhiep8125@gmail.com (OWNER + PM in my-team)
U_DEV_HIEP1 = "cac764e1-45e9-4cb5-a7dc-67b207376c13"   # hendrixtran24@gmail.com (DEVELOPER in my-team)
U_DEV_HIEP2 = "81863abb-829f-474a-94c1-c008a88b54a3"   # hiepworkspace05@gmail.com (Existing user -> DEVELOPER in my-team)
U_CLIENT_DEV = "50e59bea-ba88-4beb-91e3-06dfd21d91eb"  # client@devsphere.test (CLIENT in my-team)

U_OWNER_DSP = "10000000-0000-4000-8000-000000000002"   # owner@devsphere.io
U_PM_DSP = "10000000-0000-4000-8000-000000000003"      # pm@devsphere.io
U_DEV1_DSP = "10000000-0000-4000-8000-000000000004"    # dev1@devsphere.io
U_DEV2_DSP = "10000000-0000-4000-8000-000000000005"    # dev2@devsphere.io
U_CLIENT_DSP = "10000000-0000-4000-8000-000000000006"  # client@devsphere.io
U_VIEWER_DSP = "10000000-0000-4000-8000-000000000007"  # viewer@devsphere.io

# Existing Workspaces & Projects
WS_MY_TEAM = "47e76ddf-7893-48c1-9229-41157922648c"
PROJ_DEV = "a2424fc4-625e-45ee-bc6d-f5e7ef4573c9"
DEV_EXISTING_EPIC_1 = "ba48723b-79ab-4592-9604-515b74f7b210"     # DEV-1 EPIC QA&Testing
DEV_EXISTING_SPRINT_8 = "57b7c858-e21b-4303-a323-88c24b022c5c"   # Goat To sprint 8 (PLANNED)

WS_CORE = "20000000-0000-4000-8000-000000000001"
PROJ_DSP = "30000000-0000-4000-8000-000000000001"
DSP_SPRINT_1 = "50000000-0000-4000-8000-000000000001"
DSP_MS_1 = "51000000-0000-4000-8000-000000000001"
DSP_SV_1 = "dd000000-0000-4000-8000-000000000002"
DSP_GH_REPO = "80000000-0000-4000-8000-000000000001"
DSP_CH_TEAM = "90000000-0000-4000-8000-000000000001"
DSP_CH_CLIENT = "90000000-0000-4000-8000-000000000002"

# Deterministic e0000000 namespace for new rows inside my-team (DEV) and devsphere-core (DSP)
DEV_IDS = {
    "oauth_hiep1": "e0000001-0000-4000-8000-000000000001",
    "oauth_hiep2": "e0000001-0000-4000-8000-000000000002",
    "pm_hiep2": "e0000002-0000-4000-8000-000000000001",
    "role_hiep2": "e0000002-0000-4000-8000-000000000002",
    **{f"req_{i}": f"e0000003-0000-4000-8000-{i:012d}" for i in range(1, 6)},
    **{f"reqv_{i}": f"e0000004-0000-4000-8000-{i:012d}" for i in range(1, 7)},
    "sp_7": "e0000005-0000-4000-8000-000000000007",
    "sp_9": "e0000005-0000-4000-8000-000000000009",
    **{f"ms_{i}": f"e0000006-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"wi_{i}": f"e0000007-0000-4000-8000-{i:012d}" for i in range(2, 19)},
    **{f"dep_{i}": f"e0000008-0000-4000-8000-{i:012d}" for i in range(1, 8)},
    **{f"ac_{i}": f"e0000009-0000-4000-8000-{i:012d}" for i in range(1, 8)},
    "cap_1": "e000000a-0000-4000-8000-000000000001",
    "cap_2": "e000000a-0000-4000-8000-000000000002",
    **{f"ai_{i}": f"e000000b-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"prop_{i}": f"e000000c-0000-4000-8000-{i:012d}" for i in range(1, 4)},
    "sv_1": "e000000d-0000-4000-8000-000000000001",
    **{f"se_{i}": f"e000000e-0000-4000-8000-{i:012d}" for i in range(1, 13)},
    "gh_repo": "e000000f-0000-4000-8000-000000000001",
    **{f"gha_{i}": f"e0000010-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"ghe_{i}": f"e0000011-0000-4000-8000-{i:012d}" for i in range(1, 3)},
    **{f"ci_{i}": f"e0000012-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"cr_{i}": f"e0000013-0000-4000-8000-{i:012d}" for i in range(1, 4)},
    "ch_proj": "e0000014-0000-4000-8000-000000000001",
    "ch_team": "e0000014-0000-4000-8000-000000000002",
    "ch_task": "e0000014-0000-4000-8000-000000000003",
    "ch_client": "e0000014-0000-4000-8000-000000000004",
    **{f"msg_{i}": f"e0000015-0000-4000-8000-{i:012d}" for i in range(1, 17)},
    **{f"alert_{i}": f"e0000016-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"rep_{i}": f"e0000017-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"notif_{i}": f"e0000018-0000-4000-8000-{i:012d}" for i in range(1, 9)},
    **{f"inv_{i}": f"e0000019-0000-4000-8000-{i:012d}" for i in range(1, 3)},
    **{f"bg_{i}": f"e000001a-0000-4000-8000-{i:012d}" for i in range(1, 5)},
}

DSP_IDS = {
    "sp_2": "e1000005-0000-4000-8000-000000000002",
    **{f"wi_{i}": f"e1000007-0000-4000-8000-{i:012d}" for i in range(8, 17)},
    **{f"dep_{i}": f"e1000008-0000-4000-8000-{i:012d}" for i in range(1, 5)},
    **{f"ac_{i}": f"e1000009-0000-4000-8000-{i:012d}" for i in range(1, 4)},
    **{f"ai_{i}": f"e100000b-0000-4000-8000-{i:012d}" for i in range(1, 4)},
    "prop_pending": "e100000c-0000-4000-8000-000000000001",
    **{f"se_{i}": f"e100000e-0000-4000-8000-{i:012d}" for i in range(1, 7)},
    "ch_proj": "e1000014-0000-4000-8000-000000000001",
    "ch_task": "e1000014-0000-4000-8000-000000000002",
    **{f"msg_{i}": f"e1000015-0000-4000-8000-{i:012d}" for i in range(1, 13)},
    **{f"alert_{i}": f"e1000016-0000-4000-8000-{i:012d}" for i in range(1, 4)},
    **{f"notif_{i}": f"e1000018-0000-4000-8000-{i:012d}" for i in range(1, 7)},
}


def sql_str(value: str | None) -> str:
    if value is None:
        return "NULL"
    return "'" + value.replace("'", "''") + "'"


def sql_json(obj: object) -> str:
    return sql_str(json.dumps(obj, ensure_ascii=False)) + "::jsonb"


def sha(seed: str) -> str:
    return hashlib.sha256(seed.encode()).hexdigest()


def build_sql() -> str:
    lines: list[str] = ["BEGIN;"]

    # =========================================================================
    # PART A: Enrich existing workspace `my-team` / project `DEV`
    # =========================================================================
    weekdays = [{"dayOfWeek": d, "startMinute": 540, "endMinute": 1020} for d in range(1, 6)]
    ai_conns = [
        {"id": "team-openai", "provider": "OPENAI", "baseUrl": "https://api.openai.com", "model": "gpt-4o", "enabled": True},
        {"id": "team-vllm", "provider": "VLLM_SELF_HOST", "baseUrl": "https://llm.devsphere.local", "model": "qwen-2.5-coder-32b", "enabled": True},
    ]
    ai_routes = {"schemaVersion": 1, "REQUIREMENT_PLAN": "team-openai", "PR_REVIEW": "team-vllm", "CHAT_ANSWER": "team-openai", "REPORT_SUMMARY": "team-openai"}

    # Ensure existing workspace has AI routing & description
    lines.append(
        f"""UPDATE workspaces
SET description = COALESCE(NULLIF(btrim(description), ''), 'Không gian điều phối kỹ thuật và nghiệm thu sản phẩm Devsphere.'),
    ai_connections = CASE WHEN jsonb_array_length(COALESCE(ai_connections, '[]'::jsonb)) = 0 THEN {sql_json(ai_conns)} ELSE ai_connections END,
    ai_task_routes = COALESCE(ai_task_routes, {sql_json(ai_routes)})
WHERE id = {sql_str(WS_MY_TEAM)};"""
    )

    # Ensure existing ACTIVE accounts have GitHub OAuth & membership in my-team
    lines.append(
        f"""INSERT INTO oauth_accounts (id, user_id, provider, provider_subject, provider_login, linked_at, created_at)
SELECT {sql_str(DEV_IDS['oauth_hiep1'])}, {sql_str(U_DEV_HIEP1)}, 'GITHUB', 'gh-hieptran-dev', 'hieptran-dev', NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM oauth_accounts WHERE user_id = {sql_str(U_DEV_HIEP1)} AND provider = 'GITHUB');"""
    )
    lines.append(
        f"""INSERT INTO oauth_accounts (id, user_id, provider, provider_subject, provider_login, linked_at, created_at)
SELECT {sql_str(DEV_IDS['oauth_hiep2'])}, {sql_str(U_DEV_HIEP2)}, 'GITHUB', 'gh-hiepworkspace-dev', 'hiepworkspace-dev', NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM oauth_accounts WHERE user_id = {sql_str(U_DEV_HIEP2)} AND provider = 'GITHUB');"""
    )
    lines.append(
        f"""INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at, created_at, updated_at, version)
VALUES ({sql_str(WS_MY_TEAM)}, {sql_str(U_DEV_HIEP2)}, 'MEMBER', 'ACTIVE', NOW(), NOW(), NOW(), 0)
ON CONFLICT (workspace_id, user_id) DO NOTHING;"""
    )
    lines.append(
        f"""INSERT INTO project_members (id, project_id, workspace_id, user_id, status, joined_at, created_at, updated_at, version)
VALUES ({sql_str(DEV_IDS['pm_hiep2'])}, {sql_str(PROJ_DEV)}, {sql_str(WS_MY_TEAM)}, {sql_str(U_DEV_HIEP2)}, 'ACTIVE', NOW(), NOW(), NOW(), 0)
ON CONFLICT (project_id, user_id) DO NOTHING;"""
    )
    lines.append(
        f"""INSERT INTO project_member_roles (id, project_id, project_member_id, role, position_name, granted_by, granted_at, created_at)
SELECT {sql_str(DEV_IDS['role_hiep2'])}, {sql_str(PROJ_DEV)}, pm.id, 'DEVELOPER', 'QA & Frontend Engineer', {sql_str(U_PM_DEV)}, NOW(), NOW()
FROM project_members pm
WHERE pm.project_id = {sql_str(PROJ_DEV)} AND pm.user_id = {sql_str(U_DEV_HIEP2)}
  AND NOT EXISTS (SELECT 1 FROM project_member_roles r WHERE r.project_member_id = pm.id AND r.role = 'DEVELOPER' AND r.revoked_at IS NULL);"""
    )

    # Set project metadata + designated deadline approver (while committed_deadline is still NULL)
    lines.append(
        f"""UPDATE projects
SET description = COALESCE(NULLIF(btrim(description), ''), 'Dự án phát triển nền tảng quản lý tiến độ, lịch Gantt, chat thời gian thực và cổng nghiệm thu khách hàng.'),
    objective = COALESCE(NULLIF(btrim(objective), ''), 'Hoàn thiện Sprint 8, kiểm thử tải và bàn giao đầy đủ cho khách hàng đúng hạn.'),
    deadline_approver_id = COALESCE(deadline_approver_id, {sql_str(U_CLIENT_DEV)}),
    planned_start = LEAST(COALESCE(planned_start, DATE '2026-12-01'), DATE '2026-12-01')
WHERE id = {sql_str(PROJ_DEV)};"""
    )

    # Requirements for DEV
    dev_reqs = [
        (DEV_IDS["req_1"], "REQ-1", "REQUIREMENT", None, "Xác thực đa vai trò & Bảo mật phiên",
         "Đăng nhập Argon2id, phân quyền PM/Developer/Client và làm mới phiên an toàn.",
         "APPROVED", None, 2, U_PM_DEV, U_PM_DEV, None),
        (DEV_IDS["req_2"], "REQ-2", "REQUIREMENT", None, "Quản lý Backlog, Sprint Board & Lập lịch Gantt",
         "Hỗ trợ kéo thả Board, phụ thuộc FINISH_TO_START, tính đường găng CPM và so sánh baseline.",
         "APPROVED", None, 1, U_PM_DEV, U_PM_DEV, None),
        (DEV_IDS["req_3"], "REQ-3", "REQUIREMENT", None, "Cổng kiểm soát GitHub PR & Chất lượng CI",
         "Đồng bộ Pull Request, kiểm thử tự động CI và review độc lập trước khi cho phép chuyển Done.",
         "APPROVED", None, 1, U_PM_DEV, U_PM_DEV, None),
        (DEV_IDS["req_4"], "REQ-4", "REQUIREMENT", None, "Cổng khách hàng, Chat realtime & Báo cáo định kỳ",
         "Khách hàng xem tiến độ milestone, tải báo cáo PDF/XLSX an toàn và trao đổi trực tiếp với PM.",
         "APPROVED", None, 1, U_CLIENT_DEV, U_PM_DEV, None),
        (DEV_IDS["req_5"], "REQ-5", "CHANGE_REQUEST", DEV_IDS["req_4"], "Bổ sung xuất báo cáo tổng hợp đa dự án",
         "Yêu cầu bổ sung từ phía khách hàng: gộp số liệu nghiệm thu và cảnh báo trễ hạn vào báo cáo PDF.",
         "ASSESSING", "PENDING", 1, U_CLIENT_DEV, None,
         {"schemaVersion": 1, "estimatedExtraPoints": 8, "riskLevel": "MEDIUM", "affectedModules": ["reporting", "client-portal"]}),
    ]
    for rid, code, kind, parent, title, desc, st, cr_st, ver, rby, aby, imp in dev_reqs:
        lines.append(
            f"""INSERT INTO requirements (id, project_id, code, kind, parent_requirement_id, title, description, status, change_request_status, current_version, requested_by, approved_by, impact_json, created_at, updated_at, version)
SELECT {sql_str(rid)}, {sql_str(PROJ_DEV)}, {sql_str(code)}, {sql_str(kind)}, {sql_str(parent)}, {sql_str(title)}, {sql_str(desc)},
       {sql_str(st)}, {sql_str(cr_st)}, {ver}, {sql_str(rby)}, {sql_str(aby)}, {sql_json(imp) if imp else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM requirements WHERE id = {sql_str(rid)} OR (project_id = {sql_str(PROJ_DEV)} AND code = {sql_str(code)}));"""
        )

    dev_reqv = [
        (DEV_IDS["reqv_1"], DEV_IDS["req_1"], 1, "Đặc tả đăng nhập Argon2id và kiểm soát quyền truy cập.", "Pass toàn bộ unit test RBAC.", None, True),
        (DEV_IDS["reqv_2"], DEV_IDS["req_1"], 2, "Bổ sung rotating refresh cookie và STOMP JWT handshake.", "Pass integration test đa tab & WebSocket.", "Tăng cường bảo mật session realtime", True),
        (DEV_IDS["reqv_3"], DEV_IDS["req_2"], 1, "Biểu đồ Gantt hỗ trợ CPM và khóa entry của task đã Done.", "Đạt kiểm thử timeline & lịch sử baseline.", None, True),
        (DEV_IDS["reqv_4"], DEV_IDS["req_3"], 1, "Tích hợp GitHub webhook và review độc lập 2 developer.", "Chặn chuyển Done nếu thiếu review PASS.", None, True),
        (DEV_IDS["reqv_5"], DEV_IDS["req_4"], 1, "Tách biệt kênh CLIENT_PM và báo cáo roadmap đã công bố.", "Client không truy cập được kênh nội bộ.", None, True),
        (DEV_IDS["reqv_6"], DEV_IDS["req_5"], 1, "Mở rộng mẫu export PDF với bảng tiến độ milestone.", "Chờ PM xác nhận tác động Sprint 9.", "Khách hàng bổ sung phạm vi", False),
    ]
    for vid, rid, vno, desc, acc, chg, app in dev_reqv:
        lines.append(
            f"""INSERT INTO requirement_versions (id, project_id, requirement_id, version_no, description, acceptance_summary, change_reason, approved_at, created_at)
SELECT {sql_str(vid)}, {sql_str(PROJ_DEV)}, r.id, {vno}, {sql_str(desc)}, {sql_str(acc)}, {sql_str(chg)}, {'NOW()' if app else 'NULL'}, NOW()
FROM requirements r
WHERE r.id = {sql_str(rid)}
  AND NOT EXISTS (SELECT 1 FROM requirement_versions WHERE id = {sql_str(vid)} OR (requirement_id = r.id AND version_no = {vno}));"""
        )

    # Sprints for DEV: insert Sprint 7 as ACTIVE (if project doesn't have an active sprint yet),
    # finish Sprint 7 DONE tasks, close Sprint 7, then activate existing `Goat To sprint 8` and add Sprint 9 (PLANNED)
    lines.append(
        f"""INSERT INTO sprints (id, project_id, name, goal, start_date, end_date, status, committed_points, created_at, updated_at, version)
SELECT {sql_str(DEV_IDS['sp_7'])}, {sql_str(PROJ_DEV)}, 'Sprint 7 — Nền tảng xác thực & Dữ liệu lõi',
       'Hoàn thành đăng nhập đa vai trò, cấu trúc dự án và API nền tảng.', DATE '2026-12-01', DATE '2026-12-15', 'ACTIVE', 10.00, NOW() - INTERVAL '15 days', NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM sprints WHERE id = {sql_str(DEV_IDS['sp_7'])})
  AND NOT EXISTS (SELECT 1 FROM sprints WHERE project_id = {sql_str(PROJ_DEV)} AND status = 'ACTIVE');"""
    )
    lines.append(
        f"""INSERT INTO sprints (id, project_id, name, goal, start_date, end_date, status, committed_points, created_at, updated_at, version)
SELECT {sql_str(DEV_IDS['sp_9'])}, {sql_str(PROJ_DEV)}, 'Sprint 9 — Nghiệm thu Đối tác & Vận hành',
       'Hoàn thiện xuất báo cáo tổng hợp, xử lý bug tồn đọng và bàn giao chính thức.', DATE '2026-12-27', DATE '2027-01-10', 'PLANNED', 16.00, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM sprints WHERE id = {sql_str(DEV_IDS['sp_9'])});"""
    )

    # Milestones for DEV (4 published milestones)
    dev_ms = [
        (DEV_IDS["ms_1"], "MS-1", "M1 · Kiến trúc lõi & Phân quyền đa vai trò",
         "Bàn giao hệ thống đăng nhập, phân quyền Workspace/Project và kiểm thử tích hợp.",
         "2026-12-15", "2026-12-14", "ACCEPTED", "ACCEPTED", U_CLIENT_DEV, [
             {"name": "M1 · Kiến trúc lõi & Phân quyền đa vai trò", "actorId": U_PM_DEV, "dueDate": "2026-12-15", "decision": "SUBMITTED", "timestamp": "2026-12-14T09:00:00Z", "milestoneVersion": "1"},
             {"actorId": U_CLIENT_DEV, "comments": "Đã kiểm tra xong luồng phân quyền và xác thực, đồng ý nghiệm thu M1.", "decision": "ACCEPTED", "timestamp": "2026-12-15T10:30:00Z", "milestoneVersion": "1"},
         ]),
        (DEV_IDS["ms_2"], "MS-2", "M2 · Lịch Gantt, Board & Chat Thời gian thực",
         "Hoàn thành lập lịch CPM, Kanban Board theo sprint và hệ thống Chat phân kênh.",
         "2026-12-26", "2026-12-28", "READY_FOR_ACCEPTANCE", "PENDING_REVIEW", None, [
             {"name": "M2 · Lịch Gantt, Board & Chat Thời gian thực", "actorId": U_PM_DEV, "dueDate": "2026-12-26", "decision": "SUBMITTED", "timestamp": "2026-12-16T08:00:00Z", "milestoneVersion": "1"},
         ]),
        (DEV_IDS["ms_3"], "MS-3", "M3 · Kiểm thử tải & Cổng báo cáo Khách hàng",
         "Kiểm thử hồi quy QA toàn phần và hoàn thiện xuất báo cáo PDF/XLSX cho đối tác.",
         "2027-01-05", "2027-01-07", "AT_RISK", "NOT_SUBMITTED", None, []),
        (DEV_IDS["ms_4"], "MS-4", "M4 · Bàn giao Production & Tài liệu vận hành",
         "Nghiệm thu tổng thể hệ thống trên môi trường production.",
         "2027-01-15", "2027-01-15", "PLANNED", "NOT_SUBMITTED", None, []),
    ]
    for mid, code, name, desc, due, fc, st, ast, aby, hist in dev_ms:
        lines.append(
            f"""INSERT INTO milestones (id, project_id, code, name, description, due_date, forecast_date, status, acceptance_status, published_to_client, acceptance_history, accepted_by, accepted_at, created_at, updated_at, version)
SELECT {sql_str(mid)}, {sql_str(PROJ_DEV)}, {sql_str(code)}, {sql_str(name)}, {sql_str(desc)},
       DATE {sql_str(due)}, DATE {sql_str(fc)}, {sql_str(st)}, {sql_str(ast)}, true, {sql_json(hist)},
       {sql_str(aby)}, {'NOW() - INTERVAL \'1 day\'' if aby else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM milestones WHERE id = {sql_str(mid)});"""
        )

    # Link existing DEV-1 (QA&Testing) to MS-2 & REQ-3 if unset (preserving title/status)
    lines.append(
        f"""UPDATE work_items
SET description = COALESCE(NULLIF(btrim(description), ''), 'Epic tổng hợp kiểm thử QA, tự động hóa E2E và rà soát chất lượng toàn dự án.'),
    requirement_id = COALESCE(requirement_id, {sql_str(DEV_IDS['req_3'])}),
    milestone_id = COALESCE(milestone_id, {sql_str(DEV_IDS['ms_2'])})
WHERE id = {sql_str(DEV_EXISTING_EPIC_1)};"""
    )

    # Work Items DEV-2..DEV-18 (preserve DEV-1!)
    dev_parents = [
        (DEV_IDS["wi_2"], "DEV-2", None, DEV_IDS["req_2"], None, DEV_IDS["ms_2"], "EPIC", "CODE",
         "Quản trị Lịch biểu Gantt, Control Tower & AI Planning",
         "Hoàn thiện sơ đồ phụ thuộc DAG, giải thuật lập lịch và cảnh báo trượt hạn.",
         "IN_PROGRESS", "CRITICAL", None, [{"skill": "react", "level": 4}], ["gantt", "planning"], 200, None),
        (DEV_IDS["wi_3"], "DEV-3", None, DEV_IDS["req_4"], None, DEV_IDS["ms_4"], "EPIC", "CODE",
         "Cổng Khách hàng, Chat Realtime & Báo cáo Nghiệm thu",
         "Kênh trao đổi PM-Client tách biệt, xuất báo cáo PDF/XLSX và xác nhận deadline.",
         "IN_PROGRESS", "HIGH", None, [{"skill": "java", "level": 4}], ["client-portal", "chat"], 300, None),

        (DEV_IDS["wi_4"], "DEV-4", DEV_IDS["wi_2"], DEV_IDS["req_1"], DEV_IDS["sp_7"], DEV_IDS["ms_1"], "USER_STORY", "CODE",
         "Xây dựng lõi xác thực & phân quyền đa vai trò",
         "Kiểm soát truy cập theo role Admin, PM, Developer, Client trên từng endpoint.",
         "DONE", "HIGH", U_DEV_HIEP1, [{"skill": "java", "level": 4}], ["auth", "rbac"], 400, 5),
        (DEV_IDS["wi_5"], "DEV-5", DEV_IDS["wi_2"], DEV_IDS["req_2"], DEV_EXISTING_SPRINT_8, DEV_IDS["ms_2"], "USER_STORY", "CODE",
         "Bảng Kanban Sprint 8 & Lịch Gantt đa chế độ xem",
         "Hiển thị cột trạng thái mượt mà, bộ lọc theo người nhận và chế độ xem tuần/ngày.",
         "IN_REVIEW", "CRITICAL", U_DEV_HIEP1, [{"skill": "react", "level": 4}], ["board", "gantt"], 500, 8),
        (DEV_IDS["wi_6"], "DEV-6", DEV_EXISTING_EPIC_1, DEV_IDS["req_3"], DEV_EXISTING_SPRINT_8, DEV_IDS["ms_2"], "USER_STORY", "CODE",
         "Đồng bộ GitHub Pull Request & Cổng duyệt tự động",
         "Liên kết PR, kết quả CI run và kiểm tra review chéo trước khi approve task.",
         "IN_PROGRESS", "HIGH", U_DEV_HIEP2, [{"skill": "java", "level": 4}], ["github", "ci"], 600, 8),
        (DEV_IDS["wi_7"], "DEV-7", DEV_IDS["wi_3"], DEV_IDS["req_4"], DEV_EXISTING_SPRINT_8, DEV_IDS["ms_3"], "USER_STORY", "CODE",
         "Giao diện Tiếng Việt, Light Mode & Báo cáo Khách hàng",
         "Hoàn thiện đa ngôn ngữ EN/VI, chế độ sáng sắc nét và xuất báo cáo tiến độ.",
         "IN_PROGRESS", "HIGH", U_DEV_HIEP2, [{"skill": "nextjs", "level": 4}], ["ui", "i18n"], 700, 5),
        (DEV_IDS["wi_8"], "DEV-8", DEV_IDS["wi_3"], DEV_IDS["req_5"], DEV_IDS["sp_9"], DEV_IDS["ms_4"], "USER_STORY", "CODE",
         "Tổng hợp báo cáo đa dự án & Bàn giao vận hành",
         "Triển khai yêu cầu thay đổi REQ-5 và tài liệu nghiệm thu cuối dự án.",
         "TO_DO", "MEDIUM", U_DEV_HIEP1, [{"skill": "java", "level": 4}], ["reporting", "handover"], 800, 8),
    ]
    for wid, key, parent, req, sp, ms, wt, wk, title, desc, st, prio, ass, skills, labels, rank, pts in dev_parents:
        acc_by = U_PM_DEV if st == "DONE" else None
        comp_at = "NOW() - INTERVAL '2 days'" if st == "DONE" else "NULL"
        start_at = "NOW() - INTERVAL '12 days'" if st in ("DONE", "IN_REVIEW", "IN_PROGRESS") else "NULL"
        label_sql = "ARRAY[" + ",".join(sql_str(x) for x in labels) + "]::text[]"
        lines.append(
            f"""INSERT INTO work_items (id, project_id, item_key, parent_id, requirement_id, sprint_id, milestone_id, type, work_kind,
    title, description, status, priority, assignee_id, required_skills, labels, backlog_rank, story_points,
    estimate_minutes, remaining_minutes, time_spent_minutes, claimed_progress, verified_progress, started_at, completed_at, accepted_by, created_at, updated_at, version)
SELECT {sql_str(wid)}, {sql_str(PROJ_DEV)}, {sql_str(key)}, {sql_str(parent)}, {sql_str(req)}, {sql_str(sp)}, {sql_str(ms)}, {sql_str(wt)}, {sql_str(wk)},
    {sql_str(title)}, {sql_str(desc)}, {sql_str(st)}, {sql_str(prio)}, {sql_str(ass)}, {sql_json(skills)}, {label_sql}, {rank}, {pts if pts is not None else 'NULL'},
    {pts * 60 if pts else 0}, {0 if st == 'DONE' else (pts * 30 if pts else 0)}, {pts * 55 if st == 'DONE' else 0},
    {100 if st == 'DONE' else (65 if st == 'IN_PROGRESS' else 0)}, {100 if st == 'DONE' else 0},
    {start_at}, {comp_at}, {sql_str(acc_by)}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM work_items WHERE id = {sql_str(wid)});"""
        )

    dev_leaves = [
        # Sprint 7 DONE (DEV-9, DEV-10)
        ("wi_9", "DEV-9", "wi_4", "req_1", "sp_7", "ms_1", "TASK", "CODE",
         "Cài đặt bộ lọc RBAC & Session Rotation Cookie",
         "Áp dụng HTTP-only cookie và kiểm tra quyền live trên từng request API.",
         "DONE", "HIGH", U_DEV_HIEP1, [{"skill": "java", "level": 4}], ["security", "pr-401"], 900, 5, 420, 0, 410, 100, 100, False, None, "2026-12-12 17:00:00+07"),
        ("wi_10", "DEV-10", "wi_4", "req_1", "sp_7", "ms_1", "TASK", "CODE",
         "Viết bộ test phân quyền PM / Developer / Client",
         "Kiểm chứng 30+ test case phân quyền API và WebSocket channel.",
         "DONE", "MEDIUM", U_DEV_HIEP2, [{"skill": "junit", "level": 4}], ["qa", "rbac"], 1000, 5, 360, 0, 345, 100, 100, False, None, "2026-12-14 17:00:00+07"),

        # Sprint 8 (DEV-11..DEV-16)
        ("wi_11", "DEV-11", "wi_5", "req_2", DEV_EXISTING_SPRINT_8, "ms_2", "TASK", "CODE",
         "Nâng cấp biểu đồ Gantt & So sánh Baseline lịch biểu (PR #405)",
         "Hiển thị mốc Hôm nay, phân biệt thanh trễ hạn và xem lịch sử các lần lưu baseline.",
         "IN_REVIEW", "CRITICAL", U_DEV_HIEP1, [{"skill": "react", "level": 5}], ["gantt", "pr-405"], 1100, 8, 540, 45, 495, 92, 60, False, None, "2026-12-20 17:00:00+07"),
        ("wi_12", "DEV-12", "wi_6", "req_3", DEV_EXISTING_SPRINT_8, "ms_2", "TASK", "CODE",
         "Tối ưu hiệu năng Board & Sửa lỗi Light Mode / Tiếng Việt (PR #408)",
         "Giảm re-render danh sách công việc, sửa độ tương phản Light Mode và chuẩn hóa i18n tiếng Việt.",
         "IN_REVIEW", "HIGH", U_DEV_HIEP2, [{"skill": "nextjs", "level": 4}], ["frontend", "pr-408"], 1200, 5, 420, 30, 390, 95, 80, False, None, "2026-12-21 17:00:00+07"),
        ("wi_13", "DEV-13", "wi_7", "req_4", DEV_EXISTING_SPRINT_8, "ms_2", "TASK", "CODE",
         "Đồng bộ thông báo Realtime & Liên kết Chat trực tiếp trên Overview",
         "Hiển thị tin nhắn mới nhất, thông báo chưa đọc và phím tắt đi thẳng vào kênh chat.",
         "IN_PROGRESS", "HIGH", U_DEV_HIEP2, [{"skill": "react", "level": 4}], ["chat", "notifications"], 1300, 5, 360, 140, 220, 62, 0, False, None, "2026-12-15 17:00:00+07"),
        ("wi_14", "DEV-14", "wi_5", "req_2", DEV_EXISTING_SPRINT_8, "ms_2", "BUG", "CODE",
         "Bug: Kéo thanh Gantt sát biên phải khi zoom Detailed bị giật scroll",
         "Thanh timeline nhảy con trỏ khi người dùng kéo task vượt mép phải trên màn hình hẹp.",
         "IN_PROGRESS", "CRITICAL", U_DEV_HIEP1, [{"skill": "react", "level": 4}], ["bug", "gantt"], 1400, 5, 300, 180, 120, 40, 0, True, "Đang chờ bổ sung dữ liệu test scroll trên màn hình 1280px từ QA.", "2026-12-14 17:00:00+07"),
        ("wi_15", "DEV-15", "wi_11", "req_2", DEV_EXISTING_SPRINT_8, "ms_2", "SUBTASK", "CODE",
         "Subtask: Chạy kiểm thử Playwright cho màn hình Gantt & Board",
         "Xác nhận toàn bộ 178 bài test E2E desktop + mobile không còn lỗi.",
         "DONE", "HIGH", U_DEV_HIEP2, [{"skill": "playwright", "level": 4}], ["subtask", "e2e"], 1500, 3, 240, 0, 230, 100, 100, False, None, "2026-12-16 17:00:00+07"),
        ("wi_16", "DEV-16", "wi_7", "req_4", DEV_EXISTING_SPRINT_8, "ms_3", "BUG", "CODE",
         "Bug: Nhãn ngày hạn trên cột Backlog chưa đổi định dạng theo locale",
         "Khi chuyển ngôn ngữ sang Tiếng Việt, cột hạn cần định dạng theo chuẩn vi-VN.",
         "TO_DO", "MEDIUM", U_DEV_HIEP2, [{"skill": "javascript", "level": 4}], ["bug", "i18n"], 1600, 2, 120, 120, 0, 0, 0, False, None, "2026-12-22 17:00:00+07"),

        # Sprint 9 (DEV-17, DEV-18)
        ("wi_17", "DEV-17", "wi_8", "req_5", "sp_9", "ms_4", "TASK", "CODE",
         "Xây dựng API tổng hợp báo cáo đa dự án cho Client Portal",
         "Cho phép xuất PDF/XLSX theo yêu cầu REQ-5 kèm cảnh báo độ lệch hạn.",
         "TO_DO", "HIGH", U_DEV_HIEP1, [{"skill": "java", "level": 4}], ["reporting", "req-5"], 1700, 8, 480, 480, 0, 0, 0, False, None, "2027-01-04 17:00:00+07"),
        ("wi_18", "DEV-18", "wi_8", "req_4", "sp_9", "ms_4", "TASK", "NON_CODE",
         "Biên soạn tài liệu hướng dẫn vận hành & kịch bản UAT đối tác",
         "Tài liệu hướng dẫn từng vai trò Admin, PM, Developer, Client cho buổi bàn giao M4.",
         "TO_DO", "MEDIUM", U_DEV_HIEP2, [{"skill": "documentation", "level": 4}], ["uat", "docs"], 1800, 3, 240, 240, 0, 0, 0, False, None, "2027-01-08 17:00:00+07"),
    ]
    for (k, ikey, pk, rk, sk, mk, wt, wk, title, desc, st, prio, ass, skills, labels,
         rank, pts, est, rem, spent, claimed, verified, blocked, br, due) in dev_leaves:
        wid = DEV_IDS[k]
        pid = DEV_IDS[pk] if pk in DEV_IDS else pk
        sid = DEV_IDS[sk] if sk in DEV_IDS else sk
        label_sql = "ARRAY[" + ",".join(sql_str(x) for x in labels) + "]::text[]"
        lines.append(
            f"""INSERT INTO work_items (id, project_id, item_key, parent_id, requirement_id, sprint_id, milestone_id, type, work_kind,
    title, description, status, priority, assignee_id, required_skills, labels, backlog_rank, story_points,
    estimate_minutes, remaining_minutes, time_spent_minutes, due_at, created_at, updated_at, version)
SELECT {sql_str(wid)}, {sql_str(PROJ_DEV)}, {sql_str(ikey)}, {sql_str(pid)}, {sql_str(DEV_IDS[rk])}, {sql_str(sid)}, {sql_str(DEV_IDS[mk])},
    {sql_str(wt)}, {sql_str(wk)}, {sql_str(title)}, {sql_str(desc)}, 'TO_DO', {sql_str(prio)}, {sql_str(ass)},
    {sql_json(skills)}, {label_sql}, {rank}, {pts}.00, {est}, {est}, 0, TIMESTAMPTZ {sql_str(due)}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM work_items WHERE id = {sql_str(wid)});"""
        )
        if st in ("IN_PROGRESS", "IN_REVIEW", "DONE"):
            lines.append(
                f"""UPDATE work_items SET status = 'IN_PROGRESS', started_at = COALESCE(started_at, NOW() - INTERVAL '7 days'),
    remaining_minutes = {rem}, time_spent_minutes = {spent}, claimed_progress = {claimed},
    is_blocked = {str(blocked).lower()}, blocked_reason = {sql_str(br)}
WHERE id = {sql_str(wid)} AND status = 'TO_DO';"""
            )
        if st in ("IN_REVIEW", "DONE"):
            lines.append(
                f"""UPDATE work_items SET status = 'IN_REVIEW', remaining_minutes = {rem}, time_spent_minutes = {spent},
    claimed_progress = {claimed}, verified_progress = {verified}
WHERE id = {sql_str(wid)} AND status = 'IN_PROGRESS';"""
            )
        if st == "DONE":
            lines.append(
                f"""UPDATE work_items SET status = 'DONE', remaining_minutes = 0, time_spent_minutes = {spent},
    claimed_progress = 100, verified_progress = 100,
    completed_at = COALESCE(completed_at, NOW() - INTERVAL '1 day'), accepted_by = {sql_str(U_PM_DEV)}
WHERE id = {sql_str(wid)} AND status = 'IN_REVIEW';"""
            )

    # Transition project DEV to ACTIVE, close Sprint 7, and activate Goat To sprint 8
    lines.append(
        f"""UPDATE projects SET status = 'ACTIVE'
WHERE id = {sql_str(PROJ_DEV)} AND status = 'PLANNING';"""
    )
    lines.append(
        f"""UPDATE sprints SET status = 'CLOSED',
    review_notes = 'Hoàn thành 10/10 điểm phần xác thực và phân quyền RBAC.',
    retrospective_notes = 'Tăng cường viết Playwright E2E song song trong Sprint 8.',
    closed_at = TIMESTAMPTZ '2026-12-15 18:00:00+07'
WHERE id = {sql_str(DEV_IDS['sp_7'])} AND status = 'ACTIVE';"""
    )
    lines.append(
        f"""UPDATE sprints SET status = 'ACTIVE',
    goal = 'Hoàn tất lịch Gantt, bảng Kanban, giao diện Light Mode/Tiếng Việt và kiểm thử CI/PR.',
    committed_points = 26.00
WHERE id = {sql_str(DEV_EXISTING_SPRINT_8)} AND status = 'PLANNED';"""
    )

    # Dependencies for DEV (7 acyclic FINISH_TO_START edges)
    for did, pred, succ in [
        (DEV_IDS["dep_1"], DEV_IDS["wi_9"], DEV_IDS["wi_10"]),
        (DEV_IDS["dep_2"], DEV_IDS["wi_10"], DEV_IDS["wi_11"]),
        (DEV_IDS["dep_3"], DEV_IDS["wi_11"], DEV_IDS["wi_12"]),
        (DEV_IDS["dep_4"], DEV_IDS["wi_11"], DEV_IDS["wi_14"]),
        (DEV_IDS["dep_5"], DEV_IDS["wi_12"], DEV_IDS["wi_13"]),
        (DEV_IDS["dep_6"], DEV_IDS["wi_13"], DEV_IDS["wi_17"]),
        (DEV_IDS["dep_7"], DEV_IDS["wi_17"], DEV_IDS["wi_18"]),
    ]:
        lines.append(
            f"""INSERT INTO work_item_dependencies (id, project_id, predecessor_id, successor_id, link_type, lag_minutes, created_at)
VALUES ({sql_str(did)}, {sql_str(PROJ_DEV)}, {sql_str(pred)}, {sql_str(succ)}, 'FINISH_TO_START', 0, NOW())
ON CONFLICT DO NOTHING;"""
        )

    # Acceptance criteria for DEV (JSONB array evidence)
    for aid, wid, pos, desc, kind, st, vby, ev in [
        (DEV_IDS["ac_1"], DEV_IDS["wi_9"], 0, "Cookie refresh rotation và CSRF protection hoạt động trên tất cả route POST.", "CI_TEST", "VERIFIED", U_PM_DEV, [{"kind": "CI_TEST", "summary": "Maven verify 1086 tests pass"}]),
        (DEV_IDS["ac_2"], DEV_IDS["wi_11"], 0, "PR #405 đã được review độc lập PASS bởi developer thứ hai.", "PR", "VERIFIED", U_PM_DEV, [{"kind": "PR", "prNumber": 405}]),
        (DEV_IDS["ac_3"], DEV_IDS["wi_11"], 1, "Baseline schedule version ghi nhận đầy đủ độ lệch ngày.", "MANUAL", "NOT_EVALUATED", None, []),
        (DEV_IDS["ac_4"], DEV_IDS["wi_12"], 0, "PR #408 đạt AI Review PASS và 178/178 E2E Playwright pass.", "PR", "VERIFIED", U_PM_DEV, [{"kind": "PR", "prNumber": 408}]),
        (DEV_IDS["ac_5"], DEV_IDS["wi_13"], 0, "Hiển thị tin nhắn mới nhất và thông báo chưa đọc ngay ngoài Home & Overview.", "MANUAL", "NOT_EVALUATED", None, []),
        (DEV_IDS["ac_6"], DEV_IDS["wi_14"], 0, "Tái lập được lỗi scroll ở viewport 1280px kèm test tự động.", "CI_TEST", "NOT_MET", None, [{"kind": "CI_TEST", "summary": "Chờ mẫu video tái lập từ QA"}]),
        (DEV_IDS["ac_7"], DEV_IDS["wi_15"], 0, "Xác nhận không còn câu trộn Anh-Việt trên màn hình Sprint/Gantt.", "CI_TEST", "VERIFIED", U_PM_DEV, [{"kind": "CI_TEST", "summary": "132 unit + 178 E2E pass"}]),
    ]:
        lines.append(
            f"""INSERT INTO acceptance_criteria (id, project_id, work_item_id, position, description, evidence_kind, weight, status, evidence, verified_by, verified_at, created_at, updated_at, version)
SELECT {sql_str(aid)}, {sql_str(PROJ_DEV)}, {sql_str(wid)}, {pos}, {sql_str(desc)}, {sql_str(kind)}, 1.000, {sql_str(st)},
       {sql_json(ev)}, {sql_str(vby)}, {'NOW()' if vby else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM acceptance_criteria WHERE id = {sql_str(aid)});"""
        )

    # Developer Capacity for DEV (only if user has no capacity row yet in DEV)
    for cid, uid, skills, alloc, toff in [
        (DEV_IDS["cap_1"], U_DEV_HIEP1, [{"skill": "java", "level": 5}, {"skill": "react", "level": 4}, {"skill": "postgresql", "level": 4}], 100, [{"startAt": "2026-12-25T02:00:00Z", "endAt": "2026-12-25T06:00:00Z"}]),
        (DEV_IDS["cap_2"], U_DEV_HIEP2, [{"skill": "nextjs", "level": 4}, {"skill": "playwright", "level": 5}, {"skill": "java", "level": 3}], 90, []),
    ]:
        lines.append(
            f"""INSERT INTO developer_capacity (id, project_id, user_id, skills, weekly_slots, time_off, minutes_per_workday, allocation_pct, effective_from, created_at, updated_at, version)
SELECT {sql_str(cid)}, {sql_str(PROJ_DEV)}, {sql_str(uid)}, {sql_json(skills)}, {sql_json(weekdays)}, {sql_json(toff)},
       480, {alloc}.00, DATE '2026-12-01', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM developer_capacity WHERE id = {sql_str(cid)} OR (project_id = {sql_str(PROJ_DEV)} AND user_id = {sql_str(uid)}));"""
        )

    # AI Jobs for DEV (4 VALID jobs)
    for aid, rby, jt, mod, conn, tin, tout, ir, oj in [
        (DEV_IDS["ai_1"], U_PM_DEV, "REQUIREMENT_PLAN", "gpt-4o", "team-openai", 2100, 740,
         {"schemaVersion": 1, "requirementId": DEV_IDS["req_5"]},
         {"schemaVersion": 1, "summary": "Đề xuất chia 2 task cho yêu cầu xuất báo cáo đa dự án REQ-5."}),
        (DEV_IDS["ai_2"], U_DEV_HIEP2, "PR_REVIEW", "qwen-2.5-coder-32b", "team-vllm", 2850, 520,
         {"schemaVersion": 1, "prNumber": 408, "workItemKey": "DEV-12"},
         {"schemaVersion": 1, "verdict": "PASS", "summary": "Chuẩn hóa Light Mode & Vietnamese i18n sạch sẽ, không cảnh báo hiệu năng."}),
        (DEV_IDS["ai_3"], U_DEV_HIEP1, "CHAT_ANSWER", "gpt-4o", "team-openai", 980, 320,
         {"schemaVersion": 1, "channelId": DEV_IDS["ch_team"]},
         {"schemaVersion": 1, "answer": "Nên clamp scrollLeft theo viewport sau khi tính delta kéo trên Timeline để tránh nhảy khung hình."}),
        (DEV_IDS["ai_4"], U_PM_DEV, "REPORT_SUMMARY", "gpt-4o", "team-openai", 1640, 460,
         {"schemaVersion": 1, "milestoneId": DEV_IDS["ms_2"]},
         {"schemaVersion": 1, "summary": "Mốc MS-2 hoàn thành 85%, còn 1 bug scroll DEV-14 đang được xử lý trong Sprint 8."}),
    ]:
        lines.append(
            f"""INSERT INTO ai_jobs (id, workspace_id, project_id, requested_by, job_type, status, model_name, connection_id, route_snapshot,
    prompt_version, output_schema_version, input_refs, output_json, validation_status, validation_report, validation_attempts, tokens_in, tokens_out,
    started_at, finished_at, created_at, updated_at, version)
SELECT {sql_str(aid)}, {sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, {sql_str(rby)}, {sql_str(jt)}, 'SUCCESS', {sql_str(mod)}, {sql_str(conn)},
    {sql_json({"schemaVersion": 1, "connectionId": conn, "model": mod})}, 'v1', '1', {sql_json(ir)}, {sql_json(oj)}, 'VALID',
    '{{"schemaVersion":1,"valid":true,"errors":[]}}'::jsonb, 0, {tin}, {tout}, NOW() - INTERVAL '90 minutes', NOW() - INTERVAL '89 minutes', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM ai_jobs WHERE id = {sql_str(aid)});"""
        )

    # Baseline Proposal #1 + Schedule Version 1 + 12 Schedule Entries for DEV
    dev_prop1 = {
        "schemaVersion": "1",
        "items": [
            {"tempKey": "D-1", "targetId": DEV_IDS["wi_11"], "title": "Biểu đồ Gantt & Baseline", "estimateMinutes": 540},
            {"tempKey": "D-2", "targetId": DEV_IDS["wi_12"], "title": "Light Mode & Tiếng Việt", "estimateMinutes": 420},
            {"tempKey": "D-3", "targetId": DEV_IDS["wi_17"], "title": "Báo cáo đa dự án", "estimateMinutes": 480},
        ],
        "dependencies": [{"predecessorKey": "D-1", "successorKey": "D-2"}, {"predecessorKey": "D-2", "successorKey": "D-3"}],
    }
    lines.append(
        f"""INSERT INTO plan_proposals (id, project_id, kind, base_project_version, requirement_version_id, status, proposal_payload, solver_status, solver_details,
    changes_committed_deadline, proposed_committed_deadline, created_by, created_at, updated_at, version)
SELECT {sql_str(DEV_IDS['prop_1'])}, {sql_str(PROJ_DEV)}, 'MANUAL_REPLAN', p.version, {sql_str(DEV_IDS['reqv_2'])}, 'DRAFT',
    {sql_json(dev_prop1)}, 'FEASIBLE', '{{"schemaVersion":1,"makespanDays":42,"summary":"Lịch cơ sở Sprint 7-9 cam kết bàn giao 2027-01-15."}}'::jsonb,
    true, DATE '2027-01-15', {sql_str(U_PM_DEV)}, NOW() - INTERVAL '5 days', NOW(), 0
FROM projects p
WHERE p.id = {sql_str(PROJ_DEV)} AND p.committed_deadline IS NULL
  AND NOT EXISTS (SELECT 1 FROM plan_proposals WHERE id = {sql_str(DEV_IDS['prop_1'])});"""
    )
    lines.append(
        f"""UPDATE plan_proposals SET status = 'PENDING_APPROVAL',
    deadline_confirmed_by = {sql_str(U_CLIENT_DEV)}, deadline_confirmed_at = NOW() - INTERVAL '4 days',
    deadline_confirmation_version = version, deadline_confirmed_project_version = base_project_version
WHERE id = {sql_str(DEV_IDS['prop_1'])} AND status = 'DRAFT';"""
    )
    lines.append(
        f"""UPDATE plan_proposals SET status = 'APPLIED',
    approved_by = {sql_str(U_PM_DEV)}, approved_at = NOW() - INTERVAL '4 days',
    deadline_confirmation_version = version
WHERE id = {sql_str(DEV_IDS['prop_1'])} AND status = 'PENDING_APPROVAL';"""
    )
    lines.append(
        f"""INSERT INTO schedule_versions (id, project_id, version_no, source, proposal_id, approved_by, approved_at, planned_finish, forecast_finish, milestone_delays, baseline_snapshot, created_at)
SELECT {sql_str(DEV_IDS['sv_1'])}, {sql_str(PROJ_DEV)}, 1, 'MANUAL', {sql_str(DEV_IDS['prop_1'])}, {sql_str(U_PM_DEV)}, NOW() - INTERVAL '4 days',
       DATE '2027-01-15', DATE '2027-01-17', '{{"schemaVersion":1,"ms2SlipDays":2,"ms3SlipDays":2}}'::jsonb,
       '{{"schemaVersion":1,"workItemsCount":12}}'::jsonb, NOW() - INTERVAL '4 days'
WHERE EXISTS (SELECT 1 FROM plan_proposals WHERE id = {sql_str(DEV_IDS['prop_1'])} AND status = 'APPLIED')
  AND NOT EXISTS (SELECT 1 FROM schedule_versions WHERE id = {sql_str(DEV_IDS['sv_1'])});"""
    )

    # Non-overlapping schedule entries for DEV across Sprint 7, 8, 9
    dev_sched = [
        ("se_1", DEV_IDS["wi_4"], DEV_IDS["sp_7"], None, "2026-12-01 09:00:00+07", "2026-12-14 17:00:00+07", 0, True),
        ("se_2", DEV_IDS["wi_9"], DEV_IDS["sp_7"], U_DEV_HIEP1, "2026-12-01 09:00:00+07", "2026-12-12 17:00:00+07", 0, True),
        ("se_3", DEV_IDS["wi_10"], DEV_IDS["sp_7"], U_DEV_HIEP2, "2026-12-04 09:00:00+07", "2026-12-14 17:00:00+07", 0, True),
        ("se_4", DEV_IDS["wi_5"], DEV_EXISTING_SPRINT_8, None, "2026-12-16 09:00:00+07", "2026-12-25 17:00:00+07", 45, False),
        ("se_5", DEV_IDS["wi_6"], DEV_EXISTING_SPRINT_8, None, "2026-12-16 09:00:00+07", "2026-12-26 17:00:00+07", 30, False),
        ("se_6", DEV_IDS["wi_11"], DEV_EXISTING_SPRINT_8, U_DEV_HIEP1, "2026-12-16 09:00:00+07", "2026-12-20 17:00:00+07", 45, False),
        ("se_7", DEV_IDS["wi_14"], DEV_EXISTING_SPRINT_8, U_DEV_HIEP1, "2026-12-21 09:00:00+07", "2026-12-25 17:00:00+07", 180, False),
        ("se_8", DEV_IDS["wi_15"], DEV_EXISTING_SPRINT_8, U_DEV_HIEP2, "2026-12-16 09:00:00+07", "2026-12-17 17:00:00+07", 0, True),
        ("se_9", DEV_IDS["wi_12"], DEV_EXISTING_SPRINT_8, U_DEV_HIEP2, "2026-12-18 09:00:00+07", "2026-12-21 17:00:00+07", 30, False),
        ("se_10", DEV_IDS["wi_13"], DEV_EXISTING_SPRINT_8, U_DEV_HIEP2, "2026-12-22 09:00:00+07", "2026-12-25 17:00:00+07", 140, False),
        ("se_11", DEV_IDS["wi_17"], DEV_IDS["sp_9"], U_DEV_HIEP1, "2026-12-28 09:00:00+07", "2027-01-05 17:00:00+07", 480, False),
        ("se_12", DEV_IDS["wi_18"], DEV_IDS["sp_9"], U_DEV_HIEP2, "2026-12-28 09:00:00+07", "2027-01-08 17:00:00+07", 240, False),
    ]
    for sek, wik, spid, uid, st, en, rem, fr in dev_sched:
        lines.append(
            f"""INSERT INTO schedule_entries (id, project_id, schedule_version_id, work_item_id, sprint_id, assignee_id, start_at, finish_at, remaining_minutes_snapshot, frozen, created_at)
SELECT {sql_str(DEV_IDS[sek])}, {sql_str(PROJ_DEV)}, {sql_str(DEV_IDS['sv_1'])}, {sql_str(wik)}, {sql_str(spid)}, {sql_str(uid) if uid else 'NULL'},
       TIMESTAMPTZ {sql_str(st)}, TIMESTAMPTZ {sql_str(en)}, {rem}, {str(fr).lower()}, NOW()
WHERE EXISTS (SELECT 1 FROM schedule_versions WHERE id = {sql_str(DEV_IDS['sv_1'])})
  AND NOT EXISTS (SELECT 1 FROM schedule_entries WHERE id = {sql_str(DEV_IDS[sek])});"""
        )

    lines.append(
        f"""UPDATE projects SET active_schedule_version_id = {sql_str(DEV_IDS['sv_1'])}, committed_deadline = DATE '2027-01-15'
WHERE id = {sql_str(PROJ_DEV)} AND committed_deadline IS NULL AND active_schedule_version_id IS NULL
  AND EXISTS (SELECT 1 FROM schedule_versions WHERE id = {sql_str(DEV_IDS['sv_1'])});"""
    )

    # Proposal #2 (PENDING_APPROVAL, proposed_committed_deadline = 2027-01-20 for Client Review) & Proposal #3 (AI_REQUIREMENT DRAFT)
    dev_prop2 = {
        "schemaVersion": "1",
        "items": [
            {"tempKey": "R-1", "targetId": DEV_IDS["wi_14"], "title": "Fix bug scroll Gantt sát biên phải", "estimateMinutes": 300},
            {"tempKey": "R-2", "targetId": DEV_IDS["wi_17"], "title": "API xuất báo cáo tổng hợp đa dự án", "estimateMinutes": 480},
        ],
        "dependencies": [{"predecessorKey": "R-1", "successorKey": "R-2"}],
    }
    lines.append(
        f"""INSERT INTO plan_proposals (id, project_id, kind, base_project_version, base_schedule_version_id, requirement_version_id,
    status, proposal_payload, solver_status, solver_details, changes_committed_deadline, proposed_committed_deadline, created_by, created_at, updated_at, version)
SELECT {sql_str(DEV_IDS['prop_2'])}, {sql_str(PROJ_DEV)}, 'AUTO_REPLAN', p.version, p.active_schedule_version_id, {sql_str(DEV_IDS['reqv_6'])},
    'DRAFT', {sql_json(dev_prop2)}, 'OPTIMAL', '{{"schemaVersion":1,"summary":"Đề xuất dời hạn hợp đồng sang 2027-01-20 để xử lý DEV-14 và bổ sung REQ-5.","slipDays":5}}'::jsonb,
    true, DATE '2027-01-20', {sql_str(U_PM_DEV)}, NOW() - INTERVAL '6 hours', NOW(), 0
FROM projects p
WHERE p.id = {sql_str(PROJ_DEV)}
  AND NOT EXISTS (SELECT 1 FROM plan_proposals WHERE id = {sql_str(DEV_IDS['prop_2'])});"""
    )
    lines.append(
        f"""UPDATE plan_proposals SET status = 'PENDING_APPROVAL'
WHERE id = {sql_str(DEV_IDS['prop_2'])} AND status = 'DRAFT';"""
    )

    dev_prop3 = {
        "schemaVersion": "1",
        "items": [
            {"tempKey": "AI-1", "title": "Chuẩn hóa dữ liệu bảng tổng hợp milestone", "estimateMinutes": 240},
            {"tempKey": "AI-2", "title": "Render template PDF đa dự án chuẩn CWE-1236", "estimateMinutes": 240},
        ],
        "dependencies": [{"predecessorKey": "AI-1", "successorKey": "AI-2"}],
    }
    lines.append(
        f"""INSERT INTO plan_proposals (id, project_id, kind, base_project_version, base_schedule_version_id, requirement_version_id, ai_job_id,
    status, proposal_payload, solver_status, solver_details, changes_committed_deadline, created_by, created_at, updated_at, version)
SELECT {sql_str(DEV_IDS['prop_3'])}, {sql_str(PROJ_DEV)}, 'AI_REQUIREMENT', p.version, p.active_schedule_version_id, {sql_str(DEV_IDS['reqv_6'])}, {sql_str(DEV_IDS['ai_1'])},
    'DRAFT', {sql_json(dev_prop3)}, 'NOT_RUN', '{{"schemaVersion":1,"aiModel":"gpt-4o"}}'::jsonb, false, {sql_str(U_PM_DEV)}, NOW(), NOW(), 0
FROM projects p
WHERE p.id = {sql_str(PROJ_DEV)}
  AND NOT EXISTS (SELECT 1 FROM plan_proposals WHERE id = {sql_str(DEV_IDS['prop_3'])});"""
    )

    # GitHub, CI, Code Reviews for DEV
    sha401 = "1" * 40
    sha401_old = "b" * 40
    sha405 = "2" * 40
    sha408 = "3" * 40
    sha_c = "4" * 40

    lines.append(
        f"""INSERT INTO github_repositories (id, workspace_id, project_id, github_installation_id, github_repo_id, full_name, default_branch, private, active, last_synced_at, created_at, updated_at, version)
SELECT {sql_str(DEV_IDS['gh_repo'])}, {sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, 66012, 882019, 'hieptran24/devsphere-app', 'main', true, true, NOW() - INTERVAL '5 minutes', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM github_repositories WHERE id = {sql_str(DEV_IDS['gh_repo'])} OR (project_id = {sql_str(PROJ_DEV)} AND active = true));"""
    )
    for gid, wid, kind, obj, prno, prsha, csha, actor, st, title, pl in [
        (DEV_IDS["gha_1"], DEV_IDS["wi_9"], "PULL_REQUEST", "pr-401", 401, sha401, None, "hieptran-dev", "MERGED",
         "DEV-9: Cài đặt RBAC filter & Session Cookie Rotation", {"schemaVersion": 1, "merged": True}),
        (DEV_IDS["gha_2"], DEV_IDS["wi_11"], "PULL_REQUEST", "pr-405", 405, sha405, None, "hieptran-dev", "OPEN",
         "DEV-11: Nâng cấp biểu đồ Gantt & So sánh Baseline", {"schemaVersion": 1, "additions": 380, "deletions": 74}),
        (DEV_IDS["gha_3"], DEV_IDS["wi_12"], "PULL_REQUEST", "pr-408", 408, sha408, None, "hiepworkspace-dev", "OPEN",
         "DEV-12: Tối ưu Board, Light Mode & Tiếng Việt", {"schemaVersion": 1, "additions": 460, "deletions": 115}),
        (DEV_IDS["gha_4"], DEV_IDS["wi_13"], "COMMIT", "commit-4444", None, None, sha_c, "hiepworkspace-dev", "OPEN",
         "DEV-13: Tích hợp notification + chat telemetry ngoài Home", {"schemaVersion": 1}),
    ]:
        lines.append(
            f"""INSERT INTO github_activities (id, project_id, repository_id, work_item_id, kind, github_object_id, pr_number, pr_head_sha, commit_sha, actor_login, state, title, payload, happened_at, synced_at, created_at, updated_at, version)
SELECT {sql_str(gid)}, {sql_str(PROJ_DEV)}, r.id, {sql_str(wid)}, {sql_str(kind)}, {sql_str(obj)},
       {prno if prno is not None else 'NULL'}, {sql_str(prsha)}, {sql_str(csha)}, {sql_str(actor)}, {sql_str(st)}, {sql_str(title)},
       {sql_json(pl)}, NOW() - INTERVAL '30 minutes', NOW() - INTERVAL '5 minutes', NOW(), NOW(), 0
FROM github_repositories r
WHERE r.project_id = {sql_str(PROJ_DEV)} AND r.active = true
  AND NOT EXISTS (SELECT 1 FROM github_activities WHERE id = {sql_str(gid)});"""
        )

    for ciid, wid, run_id, hsha, prno, concl, checks, met in [
        (DEV_IDS["ci_1"], DEV_IDS["wi_9"], 90101, sha401, 401, "SUCCESS", [{"name": "maven-verify", "conclusion": "SUCCESS"}], {"schemaVersion": 1, "testsPassed": 1086}),
        (DEV_IDS["ci_2"], DEV_IDS["wi_11"], 90105, sha405, 405, "SUCCESS", [{"name": "frontend-lint-build", "conclusion": "SUCCESS"}], {"schemaVersion": 1, "testsPassed": 132}),
        (DEV_IDS["ci_3"], DEV_IDS["wi_12"], 90108, sha408, 408, "SUCCESS", [{"name": "playwright-e2e", "conclusion": "SUCCESS"}], {"schemaVersion": 1, "testsPassed": 178}),
        (DEV_IDS["ci_4"], DEV_IDS["wi_14"], 90114, sha_c, None, "FAILURE", [{"name": "gantt-edge-drag", "conclusion": "FAILURE"}], {"schemaVersion": 1, "testsFailed": 1}),
    ]:
        lines.append(
            f"""INSERT INTO ci_runs (id, project_id, repository_id, work_item_id, github_run_id, run_attempt, head_sha, pr_number, status, conclusion, checks, metrics, started_at, completed_at, created_at, updated_at, version)
SELECT {sql_str(ciid)}, {sql_str(PROJ_DEV)}, r.id, {sql_str(wid)}, {run_id}, 1, {sql_str(hsha)}, {prno if prno is not None else 'NULL'},
       'COMPLETED', {sql_str(concl)}, {sql_json(checks)}, {sql_json(met)}, NOW() - INTERVAL '20 minutes', NOW() - INTERVAL '14 minutes', NOW(), NOW(), 0
FROM github_repositories r
WHERE r.project_id = {sql_str(PROJ_DEV)} AND r.active = true
  AND NOT EXISTS (SELECT 1 FROM ci_runs WHERE id = {sql_str(ciid)});"""
        )

    for crid, wid, prno, hsha, rk, aij, rev, st, summ, finds in [
        (DEV_IDS["cr_1"], DEV_IDS["wi_11"], 405, sha405, "HUMAN", None, U_DEV_HIEP2, "PASS",
         "Đã review chéo PR #405: logic khóa entry DONE trên Gantt chuẩn xác.", []),
        (DEV_IDS["cr_2"], DEV_IDS["wi_12"], 408, sha408, "AI", DEV_IDS["ai_2"], None, "PASS",
         "AI Review PASS: bảng màu Light Mode đạt độ tương phản >= 4.5:1 và i18n tiếng Việt đầy đủ.", []),
        (DEV_IDS["cr_3"], DEV_IDS["wi_9"], 401, sha401_old, "HUMAN", None, U_DEV_HIEP2, "REQUIRES_CHANGES",
         "Cần kiểm tra bổ sung null-check ở AccessPolicy khi tài khoản chỉ có role CLIENT.", [{"file": "AccessPolicy.java", "note": "Check !roles.isEmpty()"}]),
    ]:
        lines.append(
            f"""INSERT INTO code_reviews (id, project_id, repository_id, work_item_id, pr_number, head_sha, context_version, scope, reviewer_kind, ai_job_id,
    findings, summary, status, reviewer_id, completed_at, created_at, updated_at, version)
SELECT {sql_str(crid)}, {sql_str(PROJ_DEV)}, r.id, {sql_str(wid)}, {prno}, {sql_str(hsha)}, p.version, 'PR', {sql_str(rk)}, {sql_str(aij)},
       {sql_json(finds)}, {sql_str(summ)}, {sql_str(st)}, {sql_str(rev)}, NOW() - INTERVAL '10 minutes', NOW(), NOW(), 0
FROM projects p JOIN github_repositories r ON r.project_id = p.id AND r.active = true
WHERE p.id = {sql_str(PROJ_DEV)}
  AND NOT EXISTS (SELECT 1 FROM code_reviews WHERE id = {sql_str(crid)});"""
        )

    for geid, did, et, act, pl in [
        (DEV_IDS["ghe_1"], "dev-gh-delivery-405", "pull_request", "synchronize", {"schemaVersion": 1, "pr": 405}),
        (DEV_IDS["ghe_2"], "dev-gh-delivery-408", "check_suite", "completed", {"schemaVersion": 1, "pr": 408}),
    ]:
        lines.append(
            f"""INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at, processed_at, created_at, updated_at, version)
SELECT {sql_str(geid)}, {sql_str(PROJ_DEV)}, r.id, {sql_str(did)}, {sql_str(et)}, {sql_str(act)}, {sql_json(pl)}, 'DONE', 1,
       NOW() - INTERVAL '15 minutes', NOW() - INTERVAL '14 minutes', NOW(), NOW(), 0
FROM github_repositories r
WHERE r.project_id = {sql_str(PROJ_DEV)} AND r.active = true
  AND NOT EXISTS (SELECT 1 FROM github_events WHERE id = {sql_str(geid)});"""
        )

    # Chat Channels & Messages for DEV (`my-team`)
    for chid, wid, ct, name, cby in [
        (DEV_IDS["ch_proj"], None, "PROJECT", "tong-quan-my-team", U_PM_DEV),
        (DEV_IDS["ch_team"], None, "TEAM", "ky-thuat-sprint-8", U_PM_DEV),
        (DEV_IDS["ch_task"], DEV_IDS["wi_11"], "TASK", "task-dev-11-gantt", U_DEV_HIEP1),
        (DEV_IDS["ch_client"], None, "CLIENT_PM", "trao-doi-khach-hang", U_PM_DEV),
    ]:
        lines.append(
            f"""INSERT INTO chat_channels (id, workspace_id, project_id, work_item_id, type, name, created_by, created_at, updated_at, version)
SELECT {sql_str(chid)}, {sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, {sql_str(wid)}, {sql_str(ct)}, {sql_str(name)}, {sql_str(cby)}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM chat_channels WHERE id = {sql_str(chid)});"""
        )

    dev_ch_members = [
        *[(DEV_IDS["ch_proj"], u) for u in (U_PM_DEV, U_DEV_HIEP1, U_DEV_HIEP2)],
        *[(DEV_IDS["ch_team"], u) for u in (U_PM_DEV, U_DEV_HIEP1, U_DEV_HIEP2)],
        *[(DEV_IDS["ch_task"], u) for u in (U_PM_DEV, U_DEV_HIEP1, U_DEV_HIEP2)],
        (DEV_IDS["ch_client"], U_PM_DEV),
        (DEV_IDS["ch_client"], U_CLIENT_DEV),
    ]
    for chid, uid in dev_ch_members:
        lines.append(
            f"""INSERT INTO chat_channel_members (workspace_id, project_id, channel_id, user_id, joined_at, muted, created_at, updated_at, version)
VALUES ({sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, {sql_str(chid)}, {sql_str(uid)}, NOW(), false, NOW(), NOW(), 0)
ON CONFLICT (channel_id, user_id) DO NOTHING;"""
        )

    dev_msgs = [
        (DEV_IDS["msg_1"], DEV_IDS["ch_proj"], U_PM_DEV, "USER", None, None, [], 200,
         "Chào mọi người, Sprint 7 đã đóng 10/10 điểm! Tuần này team tập trung chốt Goat To sprint 8 và chuẩn bị nghiệm thu M2."),
        (DEV_IDS["msg_2"], DEV_IDS["ch_proj"], U_DEV_HIEP1, "USER", None, None, [U_PM_DEV, U_DEV_HIEP2], 180,
         "Mình đã đẩy PR #405 phần Gantt & Baseline lên rồi, nhờ @Tran Hiep review chéo và chạy lại E2E nhé."),
        (DEV_IDS["msg_3"], DEV_IDS["ch_proj"], U_DEV_HIEP2, "USER", None, DEV_IDS["msg_2"], [U_DEV_HIEP1], 160,
         "Đã review PASS PR #405 và đẩy kèm PR #408 tối ưu Light Mode, tiếng Việt và độ mượt Board rồi nhé!"),
        (DEV_IDS["msg_4"], DEV_IDS["ch_proj"], U_PM_DEV, "USER", None, None, [U_DEV_HIEP2], 130,
         "Cảm ơn hai bạn! Nhớ đẩy tiếp task DEV-13 để trang Home và Project Overview hiển thị dữ liệu động."),

        (DEV_IDS["msg_5"], DEV_IDS["ch_team"], U_DEV_HIEP1, "USER", None, None, [U_DEV_HIEP2], 120,
         "Bug DEV-14 kéo thanh Gantt sát mép phải trên màn hình 1280px hiện đang tái lập, ai có log scroll cho mình xin thêm nhé."),
        (DEV_IDS["msg_6"], DEV_IDS["ch_team"], None, "AI", DEV_IDS["ai_3"], DEV_IDS["msg_5"], [], 110,
         "[DevSphere AI] Nên clamp scrollLeft theo viewport và dùng requestAnimationFrame khi kéo mép timeline để tránh giật khung hình."),
        (DEV_IDS["msg_7"], DEV_IDS["ch_team"], U_DEV_HIEP2, "USER", None, DEV_IDS["msg_6"], [U_DEV_HIEP1], 90,
         "Subtask DEV-15 (Playwright 178 E2E) đã chạy xanh hoàn toàn 178/178 trên desktop và mobile rồi."),
        (DEV_IDS["msg_8"], DEV_IDS["ch_team"], U_PM_DEV, "USER", None, None, [], 60,
         "Tuyệt vời, mọi người theo dõi tab Alerts trong Control Tower để xử lý nốt DEV-13 và DEV-14."),

        (DEV_IDS["msg_9"], DEV_IDS["ch_task"], U_DEV_HIEP1, "USER", None, None, [], 85,
         "Trong PR #405 mình đã tách phần hiển thị Today line và khóa sửa schedule entry khi task chuyển Done."),
        (DEV_IDS["msg_10"], DEV_IDS["ch_task"], U_DEV_HIEP2, "USER", None, DEV_IDS["msg_9"], [U_DEV_HIEP1], 70,
         "Đã test thử đổi baseline version và reload lại trang — số liệu ngày bắt đầu/kết thúc giữ nguyên chính xác."),
        (DEV_IDS["msg_11"], DEV_IDS["ch_task"], U_PM_DEV, "USER", None, None, [U_DEV_HIEP1], 45,
         "Rất ổn, hoàn thiện nốt checklist acceptance của DEV-11 là mình duyệt Done luôn."),

        (DEV_IDS["msg_12"], DEV_IDS["ch_client"], U_PM_DEV, "USER", None, None, [U_CLIENT_DEV], 75,
         "Chào anh/chị bên Client, team vừa gửi Milestone M2 lên cổng nghiệm thu và công bố báo cáo lộ trình Sprint 8."),
        (DEV_IDS["msg_13"], DEV_IDS["ch_client"], U_CLIENT_DEV, "USER", None, DEV_IDS["msg_12"], [U_PM_DEV], 55,
         "Cảm ơn team, tôi đã xem báo cáo và nhận được đề xuất gia hạn thêm 5 ngày sang 20/01/2027 cho phần báo cáo REQ-5."),
        (DEV_IDS["msg_14"], DEV_IDS["ch_client"], U_PM_DEV, "USER", None, DEV_IDS["msg_13"], [U_CLIENT_DEV], 35,
         "Dạ anh/chị có thể kiểm tra trực tiếp chi tiết chênh lệch tiến độ ở mục Mốc nghiệm thu M2 hoặc Đề xuất gia hạn."),
        (DEV_IDS["msg_15"], DEV_IDS["ch_client"], U_CLIENT_DEV, "USER", None, None, [], 15,
         "Ok PM, mình sẽ kiểm tra và xác nhận phản hồi trong hôm nay."),
        (DEV_IDS["msg_16"], DEV_IDS["ch_team"], U_PM_DEV, "USER", None, None, [], 10,
         "Client đã xác nhận nhận được báo cáo M2 và đang review đề xuất gia hạn."),
    ]
    for mid, chid, sid, sk, aij, rep, ments, mins, body in dev_msgs:
        msql = "ARRAY[" + ",".join(sql_str(m) for m in ments) + "]::uuid[]"
        lines.append(
            f"""INSERT INTO chat_messages (id, workspace_id, project_id, channel_id, sender_id, sender_kind, ai_job_id, reply_to_id, body, mentions, sent_at, created_at, updated_at, version)
SELECT {sql_str(mid)}, {sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, {sql_str(chid)}, {sql_str(sid)}, {sql_str(sk)}, {sql_str(aij)}, {sql_str(rep)},
       {sql_str(body)}, {msql}, NOW() - INTERVAL '{mins} minutes', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM chat_messages WHERE id = {sql_str(mid)});"""
        )

    # Alerts, Reports, Notifications, Invitations, Background Jobs for DEV
    for alid, wid, fp, code, sev, st, title, ev, imp, ass, ack, res in [
        (DEV_IDS["alert_1"], DEV_IDS["wi_14"], sha("dev-alert-14"), "BLOCKED_ITEM", "CRITICAL", "NEW",
         "Bug DEV-14 bị chặn do thiếu dữ liệu tái lập scroll 1280px", {"schemaVersion": 1, "workItemKey": "DEV-14"}, {"schemaVersion": 1, "estimatedSlipDays": 2}, U_PM_DEV, None, False),
        (DEV_IDS["alert_2"], DEV_IDS["wi_13"], sha("dev-alert-13"), "DEADLINE_SLIP_RISK", "HIGH", "ACKNOWLEDGED",
         "Task DEV-13 (Home & Overview động) có nguy cơ trễ 1 ngày", {"schemaVersion": 1, "workItemKey": "DEV-13"}, {"schemaVersion": 1, "estimatedSlipDays": 1}, U_DEV_HIEP2, U_PM_DEV, False),
        (DEV_IDS["alert_3"], DEV_IDS["wi_11"], sha("dev-alert-11"), "CAPACITY_OVERLOAD", "MEDIUM", "IN_PROGRESS",
         "Tải công việc của Hiep Tran tại Sprint 8 đạt 95%", {"schemaVersion": 1, "workItemKey": "DEV-11"}, {"schemaVersion": 1, "allocationPct": 95}, U_DEV_HIEP1, U_PM_DEV, False),
        (DEV_IDS["alert_4"], DEV_IDS["wi_9"], sha("dev-alert-9"), "CI_FAILURE_RESOLVED", "LOW", "RESOLVED",
         "Lỗi kiểm thử phân quyền PR #401 đã được xử lý triệt để", {"schemaVersion": 1, "workItemKey": "DEV-9"}, {"schemaVersion": 1}, U_DEV_HIEP1, U_PM_DEV, True),
    ]:
        lines.append(
            f"""INSERT INTO alerts (id, project_id, work_item_id, fingerprint, alert_code, severity, status, title, evidence, impact_snapshot,
    assigned_to, acknowledged_by, detected_at, resolved_at, created_at, updated_at, version)
SELECT {sql_str(alid)}, {sql_str(PROJ_DEV)}, {sql_str(wid)}, {sql_str(fp)}, {sql_str(code)}, {sql_str(sev)}, {sql_str(st)},
       {sql_str(title)}, {sql_json(ev)}, {sql_json(imp)}, {sql_str(ass)}, {sql_str(ack)}, NOW() - INTERVAL '8 hours',
       {'NOW() - INTERVAL \'2 days\'' if res else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM alerts WHERE id = {sql_str(alid)});"""
        )

    dev_rep1_pub = {
        "schemaVersion": 1,
        "kind": "CLIENT_BRIEF",
        "summary": "Mốc M1 đã nghiệm thu; M2 đang chờ khách hàng duyệt và dự kiến hoàn tất toàn bộ ngày 17/01/2027.",
        "brief": {
            "summary": "Dự án Devsphere quản lý quy trình phát triển, lịch biểu Gantt và cổng nghiệm thu đối tác.",
            "riskLevel": "AT_RISK",
            "riskSummary": "Cần thêm 2 ngày cho phần kiểm thử tải M3 và xử lý bug kéo scroll DEV-14.",
            "forecastFinish": "2027-01-17",
            "requirements": [
                {"title": "Xác thực & phân quyền đa vai trò", "acceptance": "Đã nghiệm thu M1, pass 1086 tests backend."},
                {"title": "Lịch biểu Gantt & Board Sprint 8", "acceptance": "PR #405 & #408 đã pass review, đang nghiệm thu M2."},
                {"title": "Báo cáo tổng hợp đa dự án (REQ-5)", "acceptance": "Chờ khách hàng xác nhận gia hạn sang 20/01/2027."},
            ],
        },
    }
    for repid, rt, ps, pe, st, cont, vis, mid, aij, aby, cpub in [
        (DEV_IDS["rep_1"], "CLIENT_ROADMAP", "2026-12-01", "2026-12-26", "PUBLISHED",
         {"schemaVersion": 1, "title": "Báo cáo lộ trình bàn giao Devsphere (Tháng 12/2026)", "summary": dev_rep1_pub["summary"]},
         True, DEV_IDS["ms_2"], DEV_IDS["ai_4"], U_PM_DEV, dev_rep1_pub),
        (DEV_IDS["rep_2"], "CLIENT_ROADMAP", "2026-12-01", "2026-12-15", "PUBLISHED",
         {"schemaVersion": 1, "title": "Báo cáo nghiệm thu Mốc M1 · Nền tảng RBAC", "summary": "Sprint 7 hoàn thành 100%."},
         True, DEV_IDS["ms_1"], None, U_PM_DEV, {"schemaVersion": 1, "summary": "Mốc M1 đã nghiệm thu hoàn chỉnh."}),
        (DEV_IDS["rep_3"], "WEEKLY", "2026-12-09", "2026-12-15", "PUBLISHED",
         {"schemaVersion": 1, "title": "Báo cáo tuần · Khởi động Sprint 8", "summary": "Đã mở Goat To sprint 8 và kiểm chứng 178 E2E tests."},
         True, None, None, U_PM_DEV, {"schemaVersion": 1, "summary": "Tổng kết tuần khởi động Sprint 8."}),
        (DEV_IDS["rep_4"], "WEEKLY", "2026-12-16", "2026-12-22", "DRAFT",
         {"schemaVersion": 1, "title": "Nháp nội bộ · Đánh giá lỗi DEV-14 & Tối ưu Home", "summary": "Bản nháp kỹ thuật nội bộ tuần hiện tại."},
         False, None, None, None, None),
    ]:
        lines.append(
            f"""INSERT INTO reports (id, project_id, type, period_start, period_end, status, content, visible_to_client, milestone_id, ai_job_id,
    generated_by, approved_by, published_at, client_publication, created_at, updated_at, version)
SELECT {sql_str(repid)}, {sql_str(PROJ_DEV)}, {sql_str(rt)}, DATE {sql_str(ps)}, DATE {sql_str(pe)}, {sql_str(st)},
       {sql_json(cont)}, {str(vis).lower()}, {sql_str(mid)}, {sql_str(aij)}, {sql_str(U_PM_DEV)}, {sql_str(aby)},
       {'NOW() - INTERVAL \'2 hours\'' if st == 'PUBLISHED' else 'NULL'}, {sql_json(cpub) if cpub else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM reports WHERE id = {sql_str(repid)});"""
        )

    for nid, uid, et, ek, title, body, link, rd in [
        (DEV_IDS["notif_1"], U_PM_DEV, "ALERT_TRIGGERED", "dev-notif-bug-14",
         "Cảnh báo khẩn: Bug DEV-14 bị chặn", "Hiep Tran cần dữ liệu tái lập scroll màn hình 1280px trong Control Tower.",
         "/w/my-team/projects?section=control-tower", False),
        (DEV_IDS["notif_2"], U_PM_DEV, "DEADLINE_PROPOSAL_PENDING", "dev-notif-prop2",
         "Đề xuất gia hạn 20/01/2027 chờ phản hồi", "Theo dõi tiến độ duyệt của khách hàng cho đề xuất REQ-5.",
         "/w/my-team/projects?section=planning", False),
        (DEV_IDS["notif_3"], U_DEV_HIEP1, "REVIEW_PASSED", "dev-notif-pr405",
         "PR #405 đã được duyệt PASS", "Tran Hiep vừa đánh giá đạt yêu cầu cho task DEV-11 · Biểu đồ Gantt.",
         "/w/my-team/projects?section=github", False),
        (DEV_IDS["notif_4"], U_DEV_HIEP1, "TASK_MENTION", "dev-notif-chat-11",
         "Bạn được nhắc tên trong #task-dev-11-gantt", "PM Trần Thanh Hiệp: hoàn thiện acceptance checklist để đóng DEV-11.",
         "/w/my-team/projects?section=chat", True),
        (DEV_IDS["notif_5"], U_DEV_HIEP2, "AI_REVIEW_DONE", "dev-notif-pr408",
         "AI Review PASS cho PR #408", "Qwen-2.5-Coder xác nhận bản sửa Light Mode & Tiếng Việt đạt chuẩn.",
         "/w/my-team/projects?section=github", False),
        (DEV_IDS["notif_6"], U_DEV_HIEP2, "TASK_ASSIGNED", "dev-notif-dev13",
         "Cập nhật tiến độ task DEV-13", "Hoàn thiện trang Home & Overview hiển thị dữ liệu động từ backend.",
         "/w/my-team/projects?section=board", False),
        (DEV_IDS["notif_7"], U_CLIENT_DEV, "MILESTONE_READY", "dev-notif-ms2",
         "Mốc M2 · Lịch Gantt, Board & Chat sẵn sàng nghiệm thu", "Mời bạn xem tiến độ thực tế và xác nhận nghiệm thu trên Client Portal.",
         "/w/my-team/projects?section=client", False),
        (DEV_IDS["notif_8"], U_CLIENT_DEV, "DEADLINE_CONFIRMATION_REQUIRED", "dev-notif-deadline-review",
         "Yêu cầu xác nhận dời hạn sang 20/01/2027", "PM đã gửi phương án điều chỉnh hạn hợp đồng kèm phân tích tác động REQ-5.",
         f"/w/my-team/deadline-review/{DEV_IDS['prop_2']}", False),
    ]:
        lines.append(
            f"""INSERT INTO notifications (id, workspace_id, user_id, project_id, event_type, event_key, title, body, deeplink, read_at, email_status, created_at, updated_at, version)
SELECT {sql_str(nid)}, {sql_str(WS_MY_TEAM)}, {sql_str(uid)}, {sql_str(PROJ_DEV)}, {sql_str(et)}, {sql_str(ek)},
       {sql_str(title)}, {sql_str(body)}, {sql_str(link)}, {'NOW() - INTERVAL \'30 minutes\'' if rd else 'NULL'}, 'NOT_REQUESTED', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE id = {sql_str(nid)});"""
        )

    for iid, email, role, pos, st, days in [
        (DEV_IDS["inv_1"], "qa.lead@myteam.demo", "QA", "Lead QA Engineer", "PENDING", 7),
        (DEV_IDS["inv_2"], "observer@myteam.demo", "VIEWER", "Advisor", "EXPIRED", -3),
    ]:
        exp = f"NOW() + INTERVAL '{days} days'" if days >= 0 else "NOW() - INTERVAL '3 days'"
        cr = "NOW() - INTERVAL '10 days'" if days < 0 else "NOW() - INTERVAL '2 hours'"
        lines.append(
            f"""INSERT INTO project_invitations (id, workspace_id, project_id, email, role, position_name, invited_by, status, created_at, expires_at, resend_at, mail_generation)
SELECT {sql_str(iid)}, {sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, {sql_str(email)}::citext, {sql_str(role)}, {sql_str(pos)}, {sql_str(U_PM_DEV)},
       {sql_str(st)}, {cr}, {exp}, NOW(), 1
WHERE NOT EXISTS (SELECT 1 FROM project_invitations WHERE id = {sql_str(iid)});"""
        )

    for idx, (bid, rby, kind, ikey, pl, res) in enumerate([
        (DEV_IDS["bg_1"], U_PM_DEV, "SCHEDULE_SOLVE", "dev-bg-solve-prop2", {"proposalId": DEV_IDS["prop_2"]}, {"status": "OPTIMAL"}),
        (DEV_IDS["bg_2"], U_CLIENT_DEV, "REPORT_EXPORT", "dev-bg-export-rep1", {"reportId": DEV_IDS["rep_1"], "format": "PDF"}, {"bytes": 14200}),
        (DEV_IDS["bg_3"], U_PM_DEV, "OUTBOX_EVENT", "dev-bg-outbox-ms2", {"milestoneId": DEV_IDS["ms_2"]}, {"dispatched": True}),
        (DEV_IDS["bg_4"], U_PM_DEV, "PROJECT_INVITATION_EMAIL", "dev-bg-inv-qa", {"invitationId": DEV_IDS["inv_1"]}, {"queued": True}),
    ], start=1):
        lines.append(
            f"""INSERT INTO background_jobs (id, workspace_id, project_id, requested_by, job_kind, idempotency_key, request_hash, payload, result, status, attempts,
    scheduled_at, started_at, finished_at, expires_at, created_at, updated_at, version)
SELECT {sql_str(bid)}, {sql_str(WS_MY_TEAM)}, {sql_str(PROJ_DEV)}, {sql_str(rby)}, {sql_str(kind)}, {sql_str(ikey)}, {sql_str(sha(f'dev-bg-{idx}'))},
       {sql_json(pl)}, {sql_json(res)}, 'SUCCESS', 1, NOW() - INTERVAL '30 minutes', NOW() - INTERVAL '29 minutes', NOW() - INTERVAL '28 minutes', NOW() + INTERVAL '7 days', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM background_jobs WHERE id = {sql_str(bid)});"""
        )

    # =========================================================================
    # PART B: Enrich existing workspace `devsphere-core` / project `DSP`
    # =========================================================================
    lines.append(
        f"""INSERT INTO sprints (id, project_id, name, goal, start_date, end_date, status, committed_points, created_at, updated_at, version)
SELECT {sql_str(DSP_IDS['sp_2'])}, {sql_str(PROJ_DSP)}, 'Sprint 2 - Performance & Reporting',
       'Optimize UI rendering speed, deliver localized reports, and fix concurrent board edge cases.',
       DATE '2026-12-16', DATE '2026-12-30', 'PLANNED', 18.00, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM sprints WHERE id = {sql_str(DSP_IDS['sp_2'])});"""
    )

    dsp_epics_stories = [
        (DSP_IDS["wi_8"], "DSP-8", None, "40000000-0000-4000-8000-000000000003", None, "8a1230fe-b64a-478e-af69-9cd47b6b176b", "EPIC", "CODE",
         "Client Delivery Portal & Performance Excellence",
         "Deliver client milestone sign-off workflow, localized Vietnamese UI, and low-latency UI interactions.",
         "IN_PROGRESS", "HIGH", None, [{"skill": "react", "level": 4}], ["frontend", "client-portal"], 800, None),
        (DSP_IDS["wi_9"], "DSP-9", DSP_IDS["wi_8"], "40000000-0000-4000-8000-000000000003", DSP_SPRINT_1, "8a1230fe-b64a-478e-af69-9cd47b6b176b", "USER_STORY", "CODE",
         "Dynamic Workspace Home & Role-Based Project Overview",
         "Show real backend workspaces, notifications, milestones, alerts, and chat snippets across roles.",
         "IN_PROGRESS", "HIGH", U_DEV2_DSP, [{"skill": "react", "level": 4}], ["home", "dashboard"], 900, 8),
        (DSP_IDS["wi_10"], "DSP-10", DSP_IDS["wi_8"], "900b014b-b9a7-4f14-9a49-49a50f7c4bb8", DSP_IDS["sp_2"], "8e5618b8-14e7-49e0-ba77-adf612c77051", "USER_STORY", "CODE",
         "Accounting Period Filtering & Performance Optimization",
         "Implement CR-1 accounting filters and memoize expensive Kanban/Gantt selectors.",
         "TO_DO", "MEDIUM", U_DEV1_DSP, [{"skill": "java", "level": 4}], ["cr-1", "performance"], 1000, 8),
    ]
    for wid, key, parent, req, sp, ms, wt, wk, title, desc, st, prio, ass, skills, labels, rank, pts in dsp_epics_stories:
        start_at = "NOW() - INTERVAL '4 days'" if st == "IN_PROGRESS" else "NULL"
        label_sql = "ARRAY[" + ",".join(sql_str(x) for x in labels) + "]::text[]"
        lines.append(
            f"""INSERT INTO work_items (id, project_id, item_key, parent_id, requirement_id, sprint_id, milestone_id, type, work_kind,
    title, description, status, priority, assignee_id, required_skills, labels, backlog_rank, story_points,
    estimate_minutes, remaining_minutes, time_spent_minutes, claimed_progress, verified_progress, started_at, created_at, updated_at, version)
SELECT {sql_str(wid)}, {sql_str(PROJ_DSP)}, {sql_str(key)}, {sql_str(parent)}, {sql_str(req)}, {sql_str(sp)}, {sql_str(ms)}, {sql_str(wt)}, {sql_str(wk)},
    {sql_str(title)}, {sql_str(desc)}, {sql_str(st)}, {sql_str(prio)}, {sql_str(ass)}, {sql_json(skills)}, {label_sql}, {rank}, {pts if pts is not None else 'NULL'},
    {pts * 60 if pts else 0}, {pts * 35 if pts else 0}, {pts * 20 if (pts and st == 'IN_PROGRESS') else 0}, {55 if st == 'IN_PROGRESS' else 0}, 0,
    {start_at}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM work_items WHERE id = {sql_str(wid)});"""
        )

    dsp_leaves = [
        ("wi_11", "DSP-11", DSP_IDS["wi_9"], "40000000-0000-4000-8000-000000000003", DSP_SPRINT_1, "8a1230fe-b64a-478e-af69-9cd47b6b176b", "TASK", "CODE",
         "Build Real-Time Notification Stream & Home Command Bar",
         "Render live notifications, active projects, and quick jumps in WorkspaceHomeContent.",
         "IN_REVIEW", "HIGH", U_DEV2_DSP, [{"skill": "react", "level": 4}], ["ui", "notifications"], 1100, 5, 360, 45, 315, 90, 50, False, None, "2026-12-19 17:00:00+00"),
        ("wi_12", "DSP-12", DSP_IDS["wi_9"], "40000000-0000-4000-8000-000000000001", DSP_SPRINT_1, DSP_MS_1, "BUG", "CODE",
         "Fix Light Mode backdrop contrast and modal focus trap",
         "Ensure crisp scrim contrast and full light-mode palette on admin and project drawers.",
         "IN_PROGRESS", "CRITICAL", U_DEV2_DSP, [{"skill": "react", "level": 4}], ["bug", "light-mode"], 1200, 3, 240, 120, 120, 50, 0, True, "Waiting for final cross-browser WebKit verification on Light Mode dialogs.", "2026-12-15 17:00:00+00"),
        ("wi_13", "DSP-13", "60000000-0000-4000-8000-000000000005", "40000000-0000-4000-8000-000000000001", DSP_SPRINT_1, DSP_MS_1, "SUBTASK", "CODE",
         "Verify independent GitHub reviewer check on DSP-5",
         "Add integration assertions confirming PR #42 passes peer review gate cleanly.",
         "DONE", "HIGH", U_DEV2_DSP, [{"skill": "java", "level": 4}], ["subtask", "github"], 1300, 2, 180, 0, 175, 100, 100, False, None, "2026-12-14 17:00:00+00"),
        ("wi_14", "DSP-14", DSP_IDS["wi_10"], "900b014b-b9a7-4f14-9a49-49a50f7c4bb8", DSP_IDS["sp_2"], "8e5618b8-14e7-49e0-ba77-adf612c77051", "TASK", "CODE",
         "Add accounting period filters to weekly & roadmap reports",
         "Filter reports by fiscal month/quarter and preserve CWE-1236 export safety.",
         "TO_DO", "HIGH", U_DEV1_DSP, [{"skill": "java", "level": 4}], ["reports", "cr-1"], 1400, 5, 420, 420, 0, 0, 0, False, None, "2026-12-26 17:00:00+00"),
        ("wi_15", "DSP-15", DSP_IDS["wi_10"], "40000000-0000-4000-8000-000000000003", DSP_IDS["sp_2"], "8e5618b8-14e7-49e0-ba77-adf612c77051", "BUG", "CODE",
         "Resolve stale cross-tab invitation memoization bug",
         "Ensure WorkspaceHomeContent recomputes localStorage invitations on storage event.",
         "IN_REVIEW", "HIGH", U_DEV2_DSP, [{"skill": "react", "level": 4}], ["bug", "invitations"], 1500, 3, 180, 30, 150, 90, 80, False, None, "2026-12-22 17:00:00+00"),
        ("wi_16", "DSP-16", DSP_IDS["wi_10"], "40000000-0000-4000-8000-000000000002", DSP_IDS["sp_2"], "8e5618b8-14e7-49e0-ba77-adf612c77051", "TASK", "NON_CODE",
         "Complete Vietnamese localization glossary & acceptance audit",
         "Audit every UI screen in Vietnamese for semantic accuracy and locale formatting.",
         "TO_DO", "MEDIUM", U_DEV2_DSP, [{"skill": "i18n", "level": 4}], ["i18n", "vi"], 1600, 3, 240, 240, 0, 0, 0, False, None, "2026-12-29 17:00:00+00"),
    ]
    for (k, ikey, pk, req, sp, ms, wt, wk, title, desc, st, prio, ass, skills, labels,
         rank, pts, est, rem, spent, claimed, verified, blocked, br, due) in dsp_leaves:
        wid = DSP_IDS[k]
        pid = DSP_IDS[pk] if pk in DSP_IDS else pk
        label_sql = "ARRAY[" + ",".join(sql_str(x) for x in labels) + "]::text[]"
        lines.append(
            f"""INSERT INTO work_items (id, project_id, item_key, parent_id, requirement_id, sprint_id, milestone_id, type, work_kind,
    title, description, status, priority, assignee_id, required_skills, labels, backlog_rank, story_points,
    estimate_minutes, remaining_minutes, time_spent_minutes, due_at, created_at, updated_at, version)
SELECT {sql_str(wid)}, {sql_str(PROJ_DSP)}, {sql_str(ikey)}, {sql_str(pid)}, {sql_str(req)}, {sql_str(sp)}, {sql_str(ms)},
    {sql_str(wt)}, {sql_str(wk)}, {sql_str(title)}, {sql_str(desc)}, 'TO_DO', {sql_str(prio)}, {sql_str(ass)},
    {sql_json(skills)}, {label_sql}, {rank}, {pts}.00, {est}, {est}, 0, TIMESTAMPTZ {sql_str(due)}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM work_items WHERE id = {sql_str(wid)});"""
        )
        if st in ("IN_PROGRESS", "IN_REVIEW", "DONE"):
            lines.append(
                f"""UPDATE work_items SET status = 'IN_PROGRESS', started_at = COALESCE(started_at, NOW() - INTERVAL '4 days'),
    remaining_minutes = {rem}, time_spent_minutes = {spent}, claimed_progress = {claimed},
    is_blocked = {str(blocked).lower()}, blocked_reason = {sql_str(br)}
WHERE id = {sql_str(wid)} AND status = 'TO_DO';"""
            )
        if st in ("IN_REVIEW", "DONE"):
            lines.append(
                f"""UPDATE work_items SET status = 'IN_REVIEW', remaining_minutes = {rem}, time_spent_minutes = {spent},
    claimed_progress = {claimed}, verified_progress = {verified}
WHERE id = {sql_str(wid)} AND status = 'IN_PROGRESS';"""
            )
        if st == "DONE":
            lines.append(
                f"""UPDATE work_items SET status = 'DONE', remaining_minutes = 0, time_spent_minutes = {spent},
    claimed_progress = 100, verified_progress = 100,
    completed_at = COALESCE(completed_at, NOW() - INTERVAL '1 day'), accepted_by = {sql_str(U_PM_DSP)}
WHERE id = {sql_str(wid)} AND status = 'IN_REVIEW';"""
            )

    # Extra Dependencies & Acceptance Criteria for DSP
    for did, pred, succ in [
        (DSP_IDS["dep_1"], "60000000-0000-4000-8000-000000000007", DSP_IDS["wi_11"]),
        (DSP_IDS["dep_2"], DSP_IDS["wi_11"], DSP_IDS["wi_14"]),
        (DSP_IDS["dep_3"], DSP_IDS["wi_12"], DSP_IDS["wi_15"]),
        (DSP_IDS["dep_4"], DSP_IDS["wi_14"], DSP_IDS["wi_16"]),
    ]:
        lines.append(
            f"""INSERT INTO work_item_dependencies (id, project_id, predecessor_id, successor_id, link_type, lag_minutes, created_at)
VALUES ({sql_str(did)}, {sql_str(PROJ_DSP)}, {sql_str(pred)}, {sql_str(succ)}, 'FINISH_TO_START', 0, NOW())
ON CONFLICT DO NOTHING;"""
        )

    for aid, wid, pos, desc, kind, st, vby, ev in [
        (DSP_IDS["ac_1"], DSP_IDS["wi_11"], 0, "Real workspace home loads workspaces, projects, and live notifications without empty dead panels.", "MANUAL", "NOT_EVALUATED", None, []),
        (DSP_IDS["ac_2"], DSP_IDS["wi_12"], 0, "Light mode body stays pure white (#ffffff) and modal scrim passes contrast audit.", "CI_TEST", "VERIFIED", U_PM_DSP, [{"kind": "CI_TEST", "summary": "appearance.spec.js passed"}]),
        (DSP_IDS["ac_3"], DSP_IDS["wi_13"], 0, "Independent GitHub developer review verified on PR #42.", "PR", "VERIFIED", U_PM_DSP, [{"kind": "PR", "prNumber": 42}]),
    ]:
        lines.append(
            f"""INSERT INTO acceptance_criteria (id, project_id, work_item_id, position, description, evidence_kind, weight, status, evidence, verified_by, verified_at, created_at, updated_at, version)
SELECT {sql_str(aid)}, {sql_str(PROJ_DSP)}, {sql_str(wid)}, {pos}, {sql_str(desc)}, {sql_str(kind)}, 1.000, {sql_str(st)},
       {sql_json(ev)}, {sql_str(vby)}, {'NOW()' if vby else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM acceptance_criteria WHERE id = {sql_str(aid)});"""
        )

    # Extra non-overlapping schedule entries inside DSP's existing active schedule_version_id (dates after 2026-12-21!)
    for sek, wik, spid, uid, st, en, rem, fr in [
        ("se_1", DSP_IDS["wi_9"], DSP_SPRINT_1, None, "2026-12-16 09:00:00+00", "2026-12-23 17:00:00+00", 165, False),
        ("se_2", DSP_IDS["wi_10"], DSP_IDS["sp_2"], None, "2026-12-24 09:00:00+00", "2026-12-30 17:00:00+00", 420, False),
        ("se_3", DSP_IDS["wi_11"], DSP_SPRINT_1, U_DEV2_DSP, "2026-12-22 09:00:00+00", "2026-12-24 17:00:00+00", 45, False),
        ("se_4", DSP_IDS["wi_12"], DSP_SPRINT_1, U_DEV2_DSP, "2026-12-25 09:00:00+00", "2026-12-26 17:00:00+00", 120, False),
        ("se_5", DSP_IDS["wi_14"], DSP_IDS["sp_2"], U_DEV1_DSP, "2026-12-22 09:00:00+00", "2026-12-27 17:00:00+00", 420, False),
        ("se_6", DSP_IDS["wi_16"], DSP_IDS["sp_2"], U_DEV2_DSP, "2026-12-27 09:00:00+00", "2026-12-30 17:00:00+00", 240, False),
    ]:
        lines.append(
            f"""INSERT INTO schedule_entries (id, project_id, schedule_version_id, work_item_id, sprint_id, assignee_id, start_at, finish_at, remaining_minutes_snapshot, frozen, created_at)
SELECT {sql_str(DSP_IDS[sek])}, {sql_str(PROJ_DSP)}, {sql_str(DSP_SV_1)}, {sql_str(wik)}, {sql_str(spid)}, {sql_str(uid) if uid else 'NULL'},
       TIMESTAMPTZ {sql_str(st)}, TIMESTAMPTZ {sql_str(en)}, {rem}, {str(fr).lower()}, NOW()
WHERE NOT EXISTS (SELECT 1 FROM schedule_entries WHERE id = {sql_str(DSP_IDS[sek])});"""
        )

    # Extra AI Jobs & Pending Deadline Proposal for DSP
    for aid, rby, jt, mod, conn, tin, tout, ir, oj in [
        (DSP_IDS["ai_1"], U_PM_DSP, "REQUIREMENT_PLAN", "gpt-4o", "demo-openai", 1820, 610,
         {"schemaVersion": 1, "requirementCode": "CR-1"},
         {"schemaVersion": 1, "summary": "Generated accounting period filter breakdown for CR-1."}),
        (DSP_IDS["ai_2"], U_DEV2_DSP, "PR_REVIEW", "qwen-2.5-coder-32b", "demo-vllm", 2400, 480,
         {"schemaVersion": 1, "prNumber": 42},
         {"schemaVersion": 1, "verdict": "PASS", "summary": "Verified STOMP RBAC & GitHub quality gates."}),
        (DSP_IDS["ai_3"], U_DEV1_DSP, "CHAT_ANSWER", "gpt-4o", "demo-openai", 920, 290,
         {"schemaVersion": 1, "channelId": DSP_CH_TEAM},
         {"schemaVersion": 1, "answer": "Use IntersectionObserver instead of synchronous getComputedStyle during scroll."}),
    ]:
        lines.append(
            f"""INSERT INTO ai_jobs (id, workspace_id, project_id, requested_by, job_type, status, model_name, connection_id, route_snapshot,
    prompt_version, output_schema_version, input_refs, output_json, validation_status, validation_report, validation_attempts, tokens_in, tokens_out,
    started_at, finished_at, created_at, updated_at, version)
SELECT {sql_str(aid)}, {sql_str(WS_CORE)}, {sql_str(PROJ_DSP)}, {sql_str(rby)}, {sql_str(jt)}, 'SUCCESS', {sql_str(mod)}, {sql_str(conn)},
    {sql_json({"schemaVersion": 1, "connectionId": conn, "model": mod})}, 'v1', '1', {sql_json(ir)}, {sql_json(oj)}, 'VALID',
    '{{"schemaVersion":1,"valid":true,"errors":[]}}'::jsonb, 0, {tin}, {tout}, NOW() - INTERVAL '70 minutes', NOW() - INTERVAL '69 minutes', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM ai_jobs WHERE id = {sql_str(aid)});"""
        )

    dsp_prop_payload = {
        "schemaVersion": "1",
        "items": [
            {"tempKey": "CR1-A", "targetId": DSP_IDS["wi_14"], "title": "Add accounting period filters", "estimateMinutes": 420},
            {"tempKey": "CR1-B", "targetId": DSP_IDS["wi_16"], "title": "Vietnamese localization audit", "estimateMinutes": 240},
        ],
        "dependencies": [{"predecessorKey": "CR1-A", "successorKey": "CR1-B"}],
    }
    lines.append(
        f"""INSERT INTO plan_proposals (id, project_id, kind, base_project_version, base_schedule_version_id, requirement_version_id, ai_job_id,
    status, proposal_payload, solver_status, solver_details, changes_committed_deadline, proposed_committed_deadline, created_by, created_at, updated_at, version)
SELECT {sql_str(DSP_IDS['prop_pending'])}, {sql_str(PROJ_DSP)}, 'AUTO_REPLAN', p.version, p.active_schedule_version_id,
       '41000000-0000-4000-8000-000000000003', {sql_str(DSP_IDS['ai_1'])}, 'DRAFT', {sql_json(dsp_prop_payload)}, 'OPTIMAL',
       '{{"schemaVersion":1,"summary":"Propose extending deadline to 2027-01-05 to accommodate CR-1 accounting filters and UI audit.","slipDays":8}}'::jsonb,
       true, DATE '2027-01-05', {sql_str(U_PM_DSP)}, NOW() - INTERVAL '3 hours', NOW(), 0
FROM projects p
WHERE p.id = {sql_str(PROJ_DSP)}
  AND NOT EXISTS (SELECT 1 FROM plan_proposals WHERE id = {sql_str(DSP_IDS['prop_pending'])});"""
    )
    lines.append(
        f"""UPDATE plan_proposals SET status = 'PENDING_APPROVAL'
WHERE id = {sql_str(DSP_IDS['prop_pending'])} AND status = 'DRAFT';"""
    )

    # Extra Chat Channels & 12 Messages across DSP (existing #core-engineering, #client-stakeholder-sync + #general-devsphere, #task-dsp-5-github)
    for chid, wid, ct, name in [
        (DSP_IDS["ch_proj"], None, "PROJECT", "general-devsphere"),
        (DSP_IDS["ch_task"], "60000000-0000-4000-8000-000000000005", "TASK", "task-dsp-5-github"),
    ]:
        lines.append(
            f"""INSERT INTO chat_channels (id, workspace_id, project_id, work_item_id, type, name, created_by, created_at, updated_at, version)
SELECT {sql_str(chid)}, {sql_str(WS_CORE)}, {sql_str(PROJ_DSP)}, {sql_str(wid)}, {sql_str(ct)}, {sql_str(name)}, {sql_str(U_PM_DSP)}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM chat_channels WHERE id = {sql_str(chid)});"""
        )

    for chid, uid in [
        *[(DSP_IDS["ch_proj"], u) for u in (U_OWNER_DSP, U_PM_DSP, U_DEV1_DSP, U_DEV2_DSP, U_VIEWER_DSP)],
        *[(DSP_IDS["ch_task"], u) for u in (U_PM_DSP, U_DEV1_DSP, U_DEV2_DSP)],
    ]:
        lines.append(
            f"""INSERT INTO chat_channel_members (workspace_id, project_id, channel_id, user_id, joined_at, muted, created_at, updated_at, version)
VALUES ({sql_str(WS_CORE)}, {sql_str(PROJ_DSP)}, {sql_str(chid)}, {sql_str(uid)}, NOW(), false, NOW(), NOW(), 0)
ON CONFLICT (channel_id, user_id) DO NOTHING;"""
        )

    for mid, chid, sid, sk, aij, ments, mins, body in [
        (DSP_IDS["msg_1"], DSP_IDS["ch_proj"], U_PM_DSP, "USER", None, [U_DEV1_DSP, U_DEV2_DSP], 220,
         "Welcome to #general-devsphere! Sprint 2 backlog (DSP-14..DSP-16) is now queued for CR-1 accounting filters and Vietnamese audit."),
        (DSP_IDS["msg_2"], DSP_IDS["ch_proj"], U_OWNER_DSP, "USER", None, [], 190,
         "Great progress on milestone M8. Let's make sure the client demo shows live alerts and schedule forecast clearly."),
        (DSP_IDS["msg_3"], DSP_IDS["ch_proj"], U_DEV2_DSP, "USER", None, [U_PM_DSP], 140,
         "Dynamic /workspace-home cards and live notifications are ready for review on DSP-11."),
        (DSP_IDS["msg_4"], DSP_CH_TEAM, U_DEV2_DSP, "USER", None, [U_DEV1_DSP], 95,
         "I verified DSP-12 in light mode; all 178 E2E checks pass once the last scroll optimization lands."),
        (DSP_IDS["msg_5"], DSP_CH_TEAM, None, "AI", DSP_IDS["ai_3"], [], 90,
         "[DevSphere AI] Tip: Replace scroll-triggered getComputedStyle loops with IntersectionObserver for smooth 60fps frames."),
        (DSP_IDS["msg_6"], DSP_CH_TEAM, U_DEV1_DSP, "USER", None, [], 75,
         "Applying that optimization now and pairing with CR-1 report export queries."),
        (DSP_IDS["msg_7"], DSP_IDS["ch_task"], U_DEV1_DSP, "USER", None, [U_DEV2_DSP], 105,
         "GitHub App RS256 sync is pulling PR #42 checks reliably every 5 minutes."),
        (DSP_IDS["msg_8"], DSP_IDS["ch_task"], U_DEV2_DSP, "USER", None, [], 65,
         "Added subtask DSP-13 integration test verifying independent developer review requirement."),
        (DSP_IDS["msg_9"], DSP_IDS["ch_task"], U_PM_DSP, "USER", None, [U_DEV1_DSP], 30,
         "Looks clean! Moving DSP-5 toward Done once final QA sign-off lands."),
        (DSP_IDS["msg_10"], DSP_CH_CLIENT, U_PM_DSP, "USER", None, [U_CLIENT_DSP], 50,
         "Hi Client Stakeholder, Milestone DEMO-REVIEW (Nghiệm thu báo cáo tài chính) is ready for your sign-off on the portal."),
        (DSP_IDS["msg_11"], DSP_CH_CLIENT, U_CLIENT_DSP, "USER", None, [U_PM_DSP], 25,
         "Received! I am reviewing the financial roadmap brief and will confirm the CR-1 deadline adjustment shortly."),
        (DSP_IDS["msg_12"], DSP_CH_CLIENT, U_PM_DSP, "USER", None, [], 10,
         "Thank you — feel free to message us anytime right here if you want changes to DEMO-REVIEW."),
    ]:
        msql = "ARRAY[" + ",".join(sql_str(m) for m in ments) + "]::uuid[]"
        lines.append(
            f"""INSERT INTO chat_messages (id, workspace_id, project_id, channel_id, sender_id, sender_kind, ai_job_id, body, mentions, sent_at, created_at, updated_at, version)
SELECT {sql_str(mid)}, {sql_str(WS_CORE)}, {sql_str(PROJ_DSP)}, {sql_str(chid)}, {sql_str(sid)}, {sql_str(sk)}, {sql_str(aij)},
       {sql_str(body)}, {msql}, NOW() - INTERVAL '{mins} minutes', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM chat_messages WHERE id = {sql_str(mid)});"""
        )

    # Extra Alerts & Notifications for DSP
    for alid, wid, fp, code, sev, st, title, ass, ack, res in [
        (DSP_IDS["alert_1"], DSP_IDS["wi_12"], sha("dsp-alert-bug-12"), "BLOCKED_ITEM", "CRITICAL", "NEW",
         "DSP-12 blocked awaiting final Safari/WebKit Light Mode check", U_PM_DSP, None, False),
        (DSP_IDS["alert_2"], "60000000-0000-4000-8000-000000000005", sha("dsp-alert-pr42"), "REVIEW_PENDING", "HIGH", "ACKNOWLEDGED",
         "DSP-5 awaiting PM Done acceptance after green CI & peer review", U_PM_DSP, U_PM_DSP, False),
        (DSP_IDS["alert_3"], "60000000-0000-4000-8000-000000000004", sha("dsp-alert-dsp4"), "CI_FAILURE_RESOLVED", "LOW", "RESOLVED",
         "DSP-4 STOMP handshake verification completed", U_DEV1_DSP, U_PM_DSP, True),
    ]:
        lines.append(
            f"""INSERT INTO alerts (id, project_id, work_item_id, fingerprint, alert_code, severity, status, title, evidence, impact_snapshot,
    assigned_to, acknowledged_by, detected_at, resolved_at, created_at, updated_at, version)
SELECT {sql_str(alid)}, {sql_str(PROJ_DSP)}, {sql_str(wid)}, {sql_str(fp)}, {sql_str(code)}, {sql_str(sev)}, {sql_str(st)},
       {sql_str(title)}, '{{"schemaVersion":1}}'::jsonb, '{{"schemaVersion":1}}'::jsonb, {sql_str(ass)}, {sql_str(ack)},
       NOW() - INTERVAL '6 hours', {'NOW() - INTERVAL \'1 day\'' if res else 'NULL'}, NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM alerts WHERE id = {sql_str(alid)});"""
        )

    for nid, uid, et, ek, title, body, link, rd in [
        (DSP_IDS["notif_1"], U_OWNER_DSP, "PROJECT_UPDATE", "dsp-owner-overview",
         "DevSphere Platform · M8 accepted & Sprint 2 ready", "Review milestone health and open executive brief on Control Tower.",
         "/w/devsphere-core/projects", False),
        (DSP_IDS["notif_2"], U_PM_DSP, "ALERT_TRIGGERED", "dsp-pm-bug-12",
         "Critical alert: DSP-12 is blocked", "Peer Developer flagged DSP-12 for final WebKit Light Mode verification.",
         "/w/devsphere-core/projects?section=control-tower", False),
        (DSP_IDS["notif_3"], U_DEV1_DSP, "TASK_MENTION", "dsp-dev1-task5",
         "PM mentioned you in #task-dsp-5-github", "DSP-5 is ready for final QA sign-off and Done acceptance.",
         "/w/devsphere-core/projects?section=chat", False),
        (DSP_IDS["notif_4"], U_DEV2_DSP, "AI_REVIEW_DONE", "dsp-dev2-ai",
         "AI Review PASS recorded for PR #42", "Qwen-2.5-Coder validated STOMP and GitHub gates.",
         "/w/devsphere-core/projects?section=github", False),
        (DSP_IDS["notif_5"], U_CLIENT_DSP, "DEADLINE_CONFIRMATION_REQUIRED", "dsp-client-cr1",
         "New schedule proposal 2027-01-05 awaits confirmation", "PM proposed extending deadline by 8 days for CR-1 accounting filters.",
         f"/w/devsphere-core/deadline-review/{DSP_IDS['prop_pending']}", False),
        (DSP_IDS["notif_6"], U_VIEWER_DSP, "REPORT_PUBLISHED", "dsp-viewer-report",
         "Published Client Roadmap & Weekly progress ready", "View latest metrics and delivery roadmap highlights.",
         "/w/devsphere-core/projects?section=reports", True),
    ]:
        lines.append(
            f"""INSERT INTO notifications (id, workspace_id, user_id, project_id, event_type, event_key, title, body, deeplink, read_at, email_status, created_at, updated_at, version)
SELECT {sql_str(nid)}, {sql_str(WS_CORE)}, {sql_str(uid)}, {sql_str(PROJ_DSP)}, {sql_str(et)}, {sql_str(ek)},
       {sql_str(title)}, {sql_str(body)}, {sql_str(link)}, {'NOW() - INTERVAL \'30 minutes\'' if rd else 'NULL'}, 'NOT_REQUESTED', NOW(), NOW(), 0
WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE id = {sql_str(nid)});"""
        )

    # Attachments (TASK_FILE, CHAT_FILE, REPORT_EXPORT, CI_ARTIFACT across DEV and DSP)
    lines.append("""
INSERT INTO attachments (id, workspace_id, project_id, work_item_id, uploaded_by, kind, storage_key, filename, content_type, file_size, sha256, visibility, scan_status, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000901'::uuid, w.workspace_id, w.project_id, w.id, p_u.id,
       'TASK_FILE', 'seed/dev/architecture-spec-v2.pdf', 'architecture-spec-v2.pdf', 'application/pdf', 1485200,
       'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f01', 'INTERNAL', 'CLEAN', NOW() - INTERVAL '3 days', NOW() - INTERVAL '3 days', 0
FROM (SELECT p.workspace_id, wi.project_id, wi.id FROM work_items wi JOIN projects p ON p.id = wi.project_id WHERE p.project_key = 'DEV' AND wi.deleted_at IS NULL ORDER BY wi.created_at LIMIT 1) w
CROSS JOIN (SELECT id FROM users WHERE email = 'tranthanhhiep8125@gmail.com' LIMIT 1) p_u
ON CONFLICT (id) DO NOTHING;

INSERT INTO attachments (id, workspace_id, project_id, chat_message_id, uploaded_by, kind, storage_key, filename, content_type, file_size, sha256, visibility, scan_status, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000902'::uuid, cm.workspace_id, cm.project_id, cm.id, p_u.id,
       'CHAT_FILE', 'seed/dev/sprint8-burndown-snapshot.png', 'sprint8-burndown-snapshot.png', 'image/png', 642800,
       'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f02', 'INTERNAL', 'CLEAN', NOW() - INTERVAL '2 days', NOW() - INTERVAL '2 days', 0
FROM (SELECT workspace_id, project_id, id FROM chat_messages WHERE deleted_at IS NULL ORDER BY sent_at LIMIT 1) cm
CROSS JOIN (SELECT id FROM users WHERE email = 'hendrixtran24@gmail.com' LIMIT 1) p_u
ON CONFLICT (id) DO NOTHING;

INSERT INTO attachments (id, workspace_id, project_id, report_id, uploaded_by, kind, storage_key, filename, content_type, file_size, sha256, visibility, scan_status, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000903'::uuid, p.workspace_id, r.project_id, r.id, p_u.id,
       'REPORT_EXPORT', 'seed/dev/weekly-executive-report.pdf', 'weekly-executive-report.pdf', 'application/pdf', 982400,
       'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f03', 'CLIENT_SHARED', 'CLEAN', NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day', 0
FROM (SELECT project_id, id FROM reports ORDER BY created_at LIMIT 1) r
JOIN projects p ON p.id = r.project_id
CROSS JOIN (SELECT id FROM users WHERE email = 'tranthanhhiep8125@gmail.com' LIMIT 1) p_u
ON CONFLICT (id) DO NOTHING;

INSERT INTO attachments (id, workspace_id, project_id, ci_run_id, uploaded_by, kind, storage_key, filename, content_type, file_size, sha256, visibility, scan_status, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000904'::uuid, p.workspace_id, cr.project_id, cr.id, p_u.id,
       'CI_ARTIFACT', 'seed/dev/playwright-junit-bundle.zip', 'playwright-junit-bundle.zip', 'application/zip', 1845600,
       'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f04', 'INTERNAL', 'CLEAN', NOW() - INTERVAL '12 hours', NOW() - INTERVAL '12 hours', 0
FROM (SELECT project_id, id FROM ci_runs ORDER BY created_at LIMIT 1) cr
JOIN projects p ON p.id = cr.project_id
CROSS JOIN (SELECT id FROM users WHERE email = 'hendrixtran24@gmail.com' LIMIT 1) p_u
ON CONFLICT (id) DO NOTHING;

INSERT INTO attachments (id, workspace_id, project_id, work_item_id, uploaded_by, kind, storage_key, filename, content_type, file_size, sha256, visibility, scan_status, created_at, updated_at, version)
SELECT 'e1000000-0000-4000-8000-000000000905'::uuid, w.workspace_id, w.project_id, w.id, p_u.id,
       'TASK_FILE', 'seed/dsp/cpsat-benchmark-results.json', 'cpsat-benchmark-results.json', 'application/json', 524288,
       'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f05', 'INTERNAL', 'CLEAN', NOW() - INTERVAL '18 hours', NOW() - INTERVAL '18 hours', 0
FROM (SELECT p.workspace_id, wi.project_id, wi.id FROM work_items wi JOIN projects p ON p.id = wi.project_id WHERE p.project_key = 'DSP' AND wi.deleted_at IS NULL ORDER BY wi.created_at LIMIT 1) w
CROSS JOIN (SELECT id FROM users WHERE email = 'pm@devsphere.io' LIMIT 1) p_u
ON CONFLICT (id) DO NOTHING;

INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at, processed_at, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000911'::uuid, gr.project_id, gr.id, 'gh-seed-delivery-911', 'push', NULL,
       '{"ref":"refs/heads/main","commits":3}'::jsonb, 'DONE', 1, NOW() - INTERVAL '4 hours', NOW() - INTERVAL '4 hours', NOW() - INTERVAL '4 hours', NOW() - INTERVAL '4 hours', 0
FROM (SELECT project_id, id FROM github_repositories ORDER BY created_at LIMIT 1) gr
ON CONFLICT (delivery_id) DO NOTHING;

INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at, processed_at, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000912'::uuid, gr.project_id, gr.id, 'gh-seed-delivery-912', 'pull_request', 'synchronize',
       '{"number":48,"action":"synchronize"}'::jsonb, 'DONE', 1, NOW() - INTERVAL '3 hours', NOW() - INTERVAL '3 hours', NOW() - INTERVAL '3 hours', NOW() - INTERVAL '3 hours', 0
FROM (SELECT project_id, id FROM github_repositories ORDER BY created_at LIMIT 1) gr
ON CONFLICT (delivery_id) DO NOTHING;

INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at, processed_at, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000913'::uuid, gr.project_id, gr.id, 'gh-seed-delivery-913', 'check_suite', 'completed',
       '{"conclusion":"success"}'::jsonb, 'DONE', 1, NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours', 0
FROM (SELECT project_id, id FROM github_repositories ORDER BY created_at LIMIT 1) gr
ON CONFLICT (delivery_id) DO NOTHING;

INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at, processed_at, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000914'::uuid, gr.project_id, gr.id, 'gh-seed-delivery-914', 'pull_request_review', 'submitted',
       '{"state":"approved"}'::jsonb, 'RECEIVED', 0, NOW() - INTERVAL '40 minutes', NULL, NOW() - INTERVAL '40 minutes', NOW() - INTERVAL '40 minutes', 0
FROM (SELECT project_id, id FROM github_repositories ORDER BY created_at LIMIT 1) gr
ON CONFLICT (delivery_id) DO NOTHING;

INSERT INTO github_events (id, project_id, repository_id, delivery_id, event_type, action, payload, process_status, attempts, received_at, processed_at, created_at, updated_at, version)
SELECT 'e0000000-0000-4000-8000-000000000915'::uuid, gr.project_id, gr.id, 'gh-seed-delivery-915', 'deployment_status', 'created',
       '{"environment":"staging"}'::jsonb, 'FAILED', 2, NOW() - INTERVAL '25 minutes', NULL, NOW() - INTERVAL '25 minutes', NOW() - INTERVAL '25 minutes', 0
FROM (SELECT project_id, id FROM github_repositories ORDER BY created_at LIMIT 1) gr
ON CONFLICT (delivery_id) DO NOTHING;
""")

    lines.append("COMMIT;")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed rich demo data into existing DevSphere accounts and workspaces.")
    parser.add_argument("--container", default="Devphere-DB")
    parser.add_argument("--db-user", default="devsphere")
    parser.add_argument("--db-name", default="devsphere")
    args = parser.parse_args()

    sql = build_sql()
    proc = subprocess.run(
        ["docker", "exec", "-i", args.container, "psql", "-U", args.db_user, "-d", args.db_name, "-v", "ON_ERROR_STOP=1"],
        input=sql,
        text=True,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        print(proc.stdout)
        print(proc.stderr, file=sys.stderr)
        return proc.returncode

    summary_sql = f"""
SELECT p.project_key, p.status, p.committed_deadline,
  (SELECT count(*) FROM requirements r WHERE r.project_id = p.id) AS reqs,
  (SELECT count(*) FROM sprints s WHERE s.project_id = p.id) AS sprints,
  (SELECT count(*) FROM milestones m WHERE m.project_id = p.id) AS milestones,
  (SELECT count(*) FROM work_items w WHERE w.project_id = p.id AND w.deleted_at IS NULL) AS work_items,
  (SELECT count(*) FROM work_item_dependencies d WHERE d.project_id = p.id) AS deps,
  (SELECT count(*) FROM plan_proposals pp WHERE pp.project_id = p.id) AS proposals,
  (SELECT count(*) FROM schedule_entries se WHERE se.project_id = p.id) AS sched_entries,
  (SELECT count(*) FROM github_activities ga WHERE ga.project_id = p.id) AS gh_acts,
  (SELECT count(*) FROM ci_runs cr WHERE cr.project_id = p.id) AS ci_runs,
  (SELECT count(*) FROM code_reviews rev WHERE rev.project_id = p.id) AS reviews,
  (SELECT count(*) FROM chat_channels c WHERE c.project_id = p.id) AS channels,
  (SELECT count(*) FROM chat_messages cm WHERE cm.project_id = p.id) AS messages,
  (SELECT count(*) FROM alerts a WHERE a.project_id = p.id) AS alerts,
  (SELECT count(*) FROM reports rep WHERE rep.project_id = p.id) AS reports,
  (SELECT count(*) FROM notifications n WHERE n.project_id = p.id) AS notifs,
  (SELECT count(*) FROM ai_jobs aj WHERE aj.project_id = p.id) AS ai_jobs
FROM projects p
WHERE p.id IN ({sql_str(PROJ_DEV)}, {sql_str(PROJ_DSP)})
ORDER BY p.project_key;
"""
    subprocess.run(
        ["docker", "exec", "-i", args.container, "psql", "-U", args.db_user, "-d", args.db_name, "-v", "ON_ERROR_STOP=1"],
        input=summary_sql,
        text=True,
        check=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
