package com.project.devsphere.operations.api.dto;

import java.time.Instant;
import java.util.List;

/**
 * Backup readiness and artifact verification summary for system administrators.
 * Never exposes filesystem paths, host details, or secret material.
 */
public record BackupStatusResponse(
        String status,
        boolean backupDirectoryConfigured,
        long maxAgeHours,
        Long databaseSizeBytes,
        Integer tableCount,
        Instant latestBackupAt,
        Long latestBackupAgeSeconds,
        List<BackupArtifact> artifacts,
        List<BackgroundJobResponse> recentBackupJobs,
        Instant checkedAt
) {

    /** Non-secret metadata for a single encrypted backup artifact. */
    public record BackupArtifact(
            String filename,
            long sizeBytes,
            Instant lastModifiedAt,
            String sha256,
            boolean sha256Present,
            boolean metadataPresent,
            String encryption,
            String database,
            String timestamp
    ) {
    }
}
