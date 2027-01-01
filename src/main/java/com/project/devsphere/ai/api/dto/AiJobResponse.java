package com.project.devsphere.ai.api.dto;

import com.project.devsphere.ai.domain.AiJob;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public record AiJobResponse(
        UUID id,
        UUID workspaceId,
        UUID projectId,
        UUID requestedBy,
        String jobType,
        String status,
        String modelName,
        String connectionId,
        Map<String, Object> routeSnapshot,
        String promptVersion,
        String outputSchemaVersion,
        Map<String, Object> inputRefs,
        Map<String, Object> outputJson,
        String validationStatus,
        Map<String, Object> validationReport,
        int validationAttempts,
        String validatedByModel,
        Integer tokensIn,
        Integer tokensOut,
        String errorCode,
        Instant startedAt,
        Instant finishedAt,
        Instant createdAt,
        Instant updatedAt,
        Long version,
        List<?> reviewExcerpts
) {
    public AiJobResponse withReviewExcerpts(List<?> excerpts) {
        return new AiJobResponse(id, workspaceId, projectId, requestedBy, jobType, status, modelName, connectionId,
                routeSnapshot, promptVersion, outputSchemaVersion, inputRefs, outputJson, validationStatus,
                validationReport, validationAttempts, validatedByModel, tokensIn, tokensOut, errorCode,
                startedAt, finishedAt, createdAt, updatedAt, version, List.copyOf(excerpts));
    }

    public static AiJobResponse from(AiJob job) {
        return from(job, null);
    }

    public static AiJobResponse from(AiJob job, UUID viewer) {
        var route = job.getRouteSnapshot();
        boolean personal = viewer != null && viewer.equals(job.getRequestedBy())
                && route != null && "PERSONAL".equals(route.get("sourceType"));
        return new AiJobResponse(
                job.getId(),
                job.getWorkspaceId(),
                job.getProjectId(),
                job.getRequestedBy(),
                job.getJobType() != null ? job.getJobType().name() : null,
                job.getStatus() != null ? job.getStatus().name() : null,
                personal ? job.getModelName() : null,
                personal ? job.getConnectionId() : null,
                personal ? route : Map.of("schemaVersion", 1),
                job.getPromptVersion(),
                job.getOutputSchemaVersion(),
                job.getInputRefs(),
                job.getOutputJson(),
                job.getValidationStatus() != null ? job.getValidationStatus().name() : null,
                job.getValidationReport(),
                job.getValidationAttempts() != null ? job.getValidationAttempts().intValue() : 0,
                personal ? job.getValidatedByModel() : null,
                job.getTokensIn(),
                job.getTokensOut(),
                job.getErrorCode(),
                job.getStartedAt(),
                job.getFinishedAt(),
                job.getCreatedAt(),
                job.getUpdatedAt(),
                job.getVersion(),
                List.of()
        );
    }
}
