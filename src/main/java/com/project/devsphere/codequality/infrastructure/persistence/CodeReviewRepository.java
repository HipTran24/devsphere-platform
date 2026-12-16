package com.project.devsphere.codequality.infrastructure.persistence;

import com.project.devsphere.codequality.domain.CodeReview;
import com.project.devsphere.sharedkernel.persistence.ProjectScopedRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface CodeReviewRepository extends ProjectScopedRepository<CodeReview> {

    List<CodeReview> findByProjectIdOrderByCreatedAtDesc(UUID projectId);

    List<CodeReview> findByProjectIdAndHeadShaOrderByCreatedAtDesc(UUID projectId, String headSha);

    List<CodeReview> findByProjectIdAndPrNumberOrderByCreatedAtDesc(UUID projectId, Integer prNumber);

    @Query(value = """
            SELECT review.*
            FROM code_reviews review
            WHERE review.project_id = :projectId
              AND (review.work_item_id = :workItemId
                OR (review.work_item_id IS NULL AND review.scope = 'PR' AND EXISTS (
                    SELECT 1 FROM github_activities pr
                    WHERE pr.project_id = review.project_id
                      AND pr.repository_id = review.repository_id
                      AND pr.kind = 'PULL_REQUEST'
                      AND pr.pr_number = review.pr_number
                      AND pr.pr_head_sha = review.head_sha
                      AND pr.work_item_id = :workItemId
                )))
            ORDER BY review.created_at DESC
            """, nativeQuery = true)
    List<CodeReview> findByProjectIdAndWorkItemIdOrderByCreatedAtDesc(
            @Param("projectId") UUID projectId, @Param("workItemId") UUID workItemId);

    Optional<CodeReview> findFirstByProjectIdAndPrNumberAndHeadShaAndReviewerKindOrderByCreatedAtDesc(
            UUID projectId, Integer prNumber, String headSha, CodeReview.ReviewerKind reviewerKind);

    Optional<CodeReview> findFirstByProjectIdAndHeadShaAndStatusOrderByCreatedAtDesc(
            UUID projectId, String headSha, CodeReview.Status status);
}
