package com.project.devsphere.reporting.infrastructure.persistence;

import com.project.devsphere.reporting.domain.Report;
import com.project.devsphere.sharedkernel.persistence.ProjectScopedRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ReportRepository extends ProjectScopedRepository<Report> {
    @Query(value = """
            SELECT * FROM reports
            WHERE project_id = :projectId AND (client_publication ->> 'kind') IS DISTINCT FROM 'CLIENT_BRIEF'
            ORDER BY created_at DESC LIMIT 100
            """, nativeQuery = true)
    List<Report> findRecentProjectReports(@Param("projectId") UUID projectId);

    List<Report> findByProjectIdOrderByCreatedAtDesc(UUID projectId);
    List<Report> findByProjectIdAndVisibleToClientTrueAndStatusOrderByPublishedAtDesc(UUID projectId, Report.Status status);
    Optional<Report> findByIdAndProjectId(UUID id, UUID projectId);
}
