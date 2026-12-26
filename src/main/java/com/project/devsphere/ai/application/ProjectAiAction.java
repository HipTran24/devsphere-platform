package com.project.devsphere.ai.application;

import com.project.devsphere.ai.api.dto.RunProjectAiRequest;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.identity.application.ProjectScope;
import com.project.devsphere.identity.domain.ProjectRole;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

final class ProjectAiAction {
    static final String VERSION = "project-v1";
    private ProjectAiAction() {}

    static Set<ProjectRole> roles(AiJob.JobType type) {
        return switch (type) {
            case REPORT_SUMMARY, REQUIREMENT_PLAN, AI_CRITIQUE -> Set.of(ProjectRole.PM);
            default -> Set.of(ProjectRole.PM, ProjectRole.DEVELOPER);
        };
    }

    static boolean readable(AiJob job, ProjectScope scope) {
        if (!VERSION.equals(job.getPromptVersion()) && job.getJobType() != AiJob.JobType.CHAT_ANSWER) return true;
        return scope.userId().equals(job.getRequestedBy()) && scope.hasAnyRole(roles(job.getJobType()));
    }

    static void requireManualJob(AiJob job) {
        if (VERSION.equals(job.getPromptVersion())) {
            throw AiException.conflict("AI_MANAGED_JOB", "Run a new analysis from the project screen.");
        }
    }

    // Do not persist the provider payload, raw code, private chat text, or issue descriptions.
    static Map<String, Object> references(Map<String, Object> data, RunProjectAiRequest request) {
        Map<String, Object> refs = new LinkedHashMap<>();
        refs.put("source", "PROJECT_ACTION");
        refs.put("schemaVersion", 1);
        if (request.targetId() != null) refs.put("targetId", request.targetId().toString());
        for (var name : List.of("requirement", "proposal", "sprint", "alert")) {
            if (data.get(name) instanceof Map<?, ?> row) {
                Map<String, Object> target = new LinkedHashMap<>();
                for (String key : List.of("id", "version", "currentVersion")) {
                    if (row.get(key) != null) target.put(key, row.get(key));
                }
                refs.put(name, target);
            }
        }
        for (String key : List.of("periodStart", "periodEnd", "periodActivity", "reviewScope", "headSha",
                "scopeTotals", "reviewedFileCount", "returnedFileCount", "indexedFiles", "omittedFiles", "baseSha")) {
            if (data.get(key) != null) refs.put(key, data.get(key));
        }
        return refs;
    }

    static String instruction(AiJob.JobType type) {
        return switch (type) {
            case PROGRESS_EXPLAIN -> "Explain progress, distinguish the selected sprint from project totals. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"blockers\":[\"...\"],\"nextSteps\":[\"...\"]}. "
                    + "Give the scoped status totals, overdue and unassigned counts, plus remaining effort when present. "
                    + "For each blocker or milestone risk, cite the item key or milestone code and the recorded reason or dates. "
                    + "Prioritize next steps and tie each to evidence. Never extrapolate sample counts.";
            case ALERT_EXPLAIN -> "Explain this specific alert and impact. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"impact\":\"...\",\"recommendedAction\":\"...\"} as concise strings. "
                    + "Name the work item, related milestone or sprint, and compare forecast and due dates when available. "
                    + "Explain what is directly affected using upstreamSample and downstreamSample. Distinguish recorded evidence "
                    + "from likely causes and say which check would confirm each uncertain cause.";
            case REPORT_SUMMARY -> "Write a concise internal report for periodStart through periodEnd. "
                    + "Use periodActivity for changes, and metrics only for explicitly labeled current totals. "
                    + "Use short paragraphs for delivery, milestones and risks when the period has data. Cite relevant "
                    + "work item and milestone codes, alert dates and next steps. Never call an out-of-period item completed in the period. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"nextSteps\":[\"...\"],\"metrics\":{...}} with an exact copy of supplied metrics. No unsupported claims.";
            case REQUIREMENT_PLAN -> "Break down the selected requirement into 1-8 tasks in dependency order. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"items\":[{\"key\":\"T1\",\"title\":\"...\",\"description\":\"...\","
                    + "\"estimateMinutes\":60,\"workKind\":\"CODE\",\"priority\":\"MEDIUM\",\"dependsOn\":[]}]}. "
                    + "Each item must have a unique short key such as T1, title up to 150 characters, description, "
                    + "estimateMinutes as a positive integer, workKind (CODE or NON_CODE), priority (LOW, MEDIUM, HIGH or CRITICAL), "
                    + "and dependsOn as an array of earlier keys (use [] when none). Use acceptanceSummary to specify what each task "
                    + "must demonstrate. Avoid resuggesting completed or existing work. Link follow-on work to existing item keys "
                    + "in descriptions only, not in dependsOn. State uncertainties and label estimates as estimates. No UUIDs.";
            case PUSH_REVIEW, PR_REVIEW -> "Review only the supplied evidence. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"findings\":[{\"filePath\":\"...\",\"line\":1,\"severity\":\"MEDIUM\",\"message\":\"...\"}]}. "
                    + "For reviewScope metadata explicitly state that no diff was available, return \"findings\":[] and explain the available CI evidence including run ID, attempt and conclusion. "
                    + "With patch, each finding needs filePath from diffFiles, line (integer inside that file's minLine..maxLine), "
                    + "severity (CRITICAL, HIGH, MEDIUM or LOW) and message. "
                    + "If repositorySource is supplied, use matching code outside the diff to check callers, dependencies and tests. "
                    + "Cite supporting files and source lines in each finding message when supplied. The finding location itself "
                    + "must still point to a shown diff line. Use baseRepositorySource only for behavior before the change. "
                    + "Explain why each finding matters and suggest a verification step. Report reviewedFileCount and the scope "
                    + "of the excerpts. Never reproduce source text or claim that a partial review covers all files.";
            case AI_CRITIQUE -> "Assess feasibility of the selected proposal using the supplied evidence only. "
                    + "Return {\"schemaVersion\":1,\"critique\":\"...\",\"verdict\":\"PASS\" or \"REVISE\",\"recommendations\":[\"...\"]}. "
                    + "Compare the proposal baseline version and deadline against the current project. Explain solver status, "
                    + "late work, milestone risks, and missing constraints using item keys or milestone codes. Recommend steps "
                    + "to resolve the specific gaps. Use REVISE if feasibility cannot be established from provided data.";
            case CHAT_ANSWER -> "Answer the prompt in the same language using {\"schemaVersion\":1,\"answer\":\"...\"} (plain text). "
                    + "Use the supplied project context. Explain when data is missing or sampled.";
        };
    }
}
