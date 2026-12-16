package com.project.devsphere.codequality.infrastructure.persistence;

import com.project.devsphere.codequality.domain.CiRun;
import com.project.devsphere.sharedkernel.persistence.ProjectScopedRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface CiRunRepository extends ProjectScopedRepository<CiRun> {

    Optional<CiRun> findByRepositoryIdAndGithubRunIdAndRunAttempt(UUID repositoryId, Long githubRunId, Integer runAttempt);

    List<CiRun> findByProjectIdOrderByCreatedAtDesc(UUID projectId);

    List<CiRun> findByProjectIdAndHeadShaOrderByCreatedAtDesc(UUID projectId, String headSha);

    List<CiRun> findByProjectIdAndPrNumberOrderByCreatedAtDesc(UUID projectId, Integer prNumber);

    @Query(value = """
            SELECT run.*
            FROM ci_runs run
            WHERE run.project_id = :projectId
              AND (run.work_item_id = :workItemId
                OR (run.work_item_id IS NULL AND EXISTS (
                    SELECT 1 FROM github_activities pr
                    WHERE pr.project_id = run.project_id
                      AND pr.repository_id = run.repository_id
                      AND pr.kind = 'PULL_REQUEST'
                      AND pr.pr_number = run.pr_number
                      AND pr.pr_head_sha = run.head_sha
                      AND pr.work_item_id = :workItemId
                )))
            ORDER BY run.created_at DESC
            """, nativeQuery = true)
    List<CiRun> findByProjectIdAndWorkItemIdOrderByCreatedAtDesc(
            @Param("projectId") UUID projectId, @Param("workItemId") UUID workItemId);

    Optional<CiRun> findFirstByProjectIdAndHeadShaAndStatusOrderByCompletedAtDesc(UUID projectId, String headSha, CiRun.Status status);

    Optional<CiRun> findFirstByProjectIdAndHeadShaAndStatusAndConclusionOrderByCompletedAtDesc(
            UUID projectId, String headSha, CiRun.Status status, CiRun.Conclusion conclusion);
}
