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
        for (String key : List.of("periodStart", "periodEnd", "periodActivity", "reviewScope", "headSha")) {
            if (data.get(key) != null) refs.put(key, data.get(key));
        }
        return refs;
    }

    static String instruction(AiJob.JobType type) {
        return switch (type) {
            case PROGRESS_EXPLAIN -> "Explain progress, distinguish the selected sprint from project totals. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"blockers\":[\"...\"],\"nextSteps\":[\"...\"]}. "
                    + "Never extrapolate sample counts.";
            case ALERT_EXPLAIN -> "Explain this specific alert and impact. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"impact\":\"...\",\"recommendedAction\":\"...\"} as concise strings. "
                    + "Distinguish evidence from likely causes.";
            case REPORT_SUMMARY -> "Write a concise internal report for periodStart through periodEnd. "
                    + "Use periodActivity for changes, and metrics only for explicitly labeled current totals. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"nextSteps\":[\"...\"],\"metrics\":{...}} with an exact copy of supplied metrics. No unsupported claims.";
            case REQUIREMENT_PLAN -> "Break down the selected requirement into 1-8 tasks in dependency order. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"items\":[{\"key\":\"T1\",\"title\":\"...\",\"description\":\"...\","
                    + "\"estimateMinutes\":60,\"workKind\":\"CODE\",\"priority\":\"MEDIUM\",\"dependsOn\":[]}]}. "
                    + "Each item must have a unique short key such as T1, title up to 150 characters, description, "
                    + "estimateMinutes as a positive integer, workKind (CODE or NON_CODE), priority (LOW, MEDIUM, HIGH or CRITICAL), "
                    + "and dependsOn as an array of earlier keys (use [] when none). No UUIDs.";
            case PUSH_REVIEW, PR_REVIEW -> "Review only the supplied evidence. "
                    + "Return {\"schemaVersion\":1,\"summary\":\"...\",\"findings\":[{\"filePath\":\"...\",\"line\":1,\"severity\":\"MEDIUM\",\"message\":\"...\"}]}. "
                    + "For reviewScope metadata explicitly state that no code was inspected, return \"findings\":[] and discuss CI only. "
                    + "With patch, each finding needs filePath from diffFiles, line (integer inside that file's minLine..maxLine), "
                    + "severity (CRITICAL, HIGH, MEDIUM or LOW) and message. "
                    + "Never reproduce source text or claim that a partial review covers all files.";
            case AI_CRITIQUE -> "Assess feasibility of the selected proposal using the supplied evidence only. "
                    + "Return {\"schemaVersion\":1,\"critique\":\"...\",\"verdict\":\"PASS\" or \"REVISE\",\"recommendations\":[\"...\"]}.";
            case CHAT_ANSWER -> "Answer the prompt in the same language using {\"schemaVersion\":1,\"answer\":\"...\"} (plain text). "
                    + "Use the supplied project context. Explain when data is missing or sampled.";
        };
    }
}
