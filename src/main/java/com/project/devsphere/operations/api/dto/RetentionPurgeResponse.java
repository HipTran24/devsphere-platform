package com.project.devsphere.operations.api.dto;

import java.time.Instant;

/** Summary of bounded retention purge counts across operational tables. */
public record RetentionPurgeResponse(
        long deletedAuthSessions,
        long deletedAuthTokens,
        long deletedBackgroundJobs,
        long deletedGithubEvents,
        long totalDeleted,
        int sessionsDays,
        int tokensDays,
        int jobsDays,
        int githubEventsDays,
        int batchLimit,
        Instant purgedAt
) {
}
