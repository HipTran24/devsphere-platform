package com.project.devsphere.clientportal.application;

import com.project.devsphere.clientportal.api.dto.ClientDeliveryProgressResponse;
import com.project.devsphere.clientportal.api.dto.ClientPortfolioResponse;
import com.project.devsphere.clientportal.api.dto.ClientProjectOverviewResponse;
import com.project.devsphere.clientportal.api.dto.CreateProjectMilestoneRequest;
import com.project.devsphere.clientportal.api.dto.UpdateProjectMilestoneRequest;
import com.project.devsphere.clientportal.api.dto.MilestoneReviewReceiptResponse;
import com.project.devsphere.clientportal.api.dto.PublishedMilestoneResponse;
import com.project.devsphere.clientportal.api.dto.PublishedReportResponse;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.cache.PostCommitCacheEvictor;
import com.project.devsphere.project.domain.Milestone;
import com.project.devsphere.project.infrastructure.persistence.MilestoneRepository;
import com.project.devsphere.reporting.domain.Report;
import com.project.devsphere.reporting.infrastructure.persistence.ReportRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.Cache;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

@Service
@Transactional
public class ClientPortalService {

    private final MilestoneRepository milestoneRepository;
    private final ReportRepository reportRepository;
    private final AccessPolicy accessPolicy;
    private final JdbcTemplate jdbcTemplate;
    private final DevSphereCacheManager cacheManager;
    private final PostCommitCacheEvictor cacheEvictor;

    public ClientPortalService(
            MilestoneRepository milestoneRepository,
            ReportRepository reportRepository,
            AccessPolicy accessPolicy,
            JdbcTemplate jdbcTemplate) {
        this(milestoneRepository, reportRepository, accessPolicy, jdbcTemplate, null, null);
    }

    @Autowired
    public ClientPortalService(
            MilestoneRepository milestoneRepository,
            ReportRepository reportRepository,
            AccessPolicy accessPolicy,
            JdbcTemplate jdbcTemplate,
            ObjectProvider<DevSphereCacheManager> cacheManagerProvider,
            ObjectProvider<PostCommitCacheEvictor> cacheEvictorProvider) {
        this.milestoneRepository = Objects.requireNonNull(milestoneRepository, "milestoneRepository must not be null");
        this.reportRepository = Objects.requireNonNull(reportRepository, "reportRepository must not be null");
        this.accessPolicy = Objects.requireNonNull(accessPolicy, "accessPolicy must not be null");
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.cacheManager = cacheManagerProvider != null ? cacheManagerProvider.getIfAvailable() : null;
        this.cacheEvictor = cacheEvictorProvider != null ? cacheEvictorProvider.getIfAvailable() : null;
    }

    @Transactional(readOnly = true)
    public ClientProjectOverviewResponse getClientProjectOverview(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {

        accessPolicy.requireProjectMember(principal, workspaceId, projectId);

        Cache summaryCache = cacheManager != null
                ? cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY)
                : null;
        String cacheKey = projectId.toString();
        if (summaryCache != null) {
            ClientProjectOverviewResponse cached = summaryCache.get(cacheKey, ClientProjectOverviewResponse.class);
            if (cached != null && cached.description() == null && cached.plannedStart() == null && cached.deliveryProgress() != null) {
                return cached;
            }
        }

        // Fetch high-level project information only (Zero Data Leak: no git, no PRs, no CI, no capacity)
        Map<String, Object> projectRow = jdbcTemplate.queryForMap("""
                SELECT name, project_key, objective, status, committed_deadline
                FROM projects
                WHERE id = ? AND workspace_id = ?
                """, projectId, workspaceId);

        String projectName = (String) projectRow.get("name");
        String projectKey = (String) projectRow.get("project_key");
        String objective = (String) projectRow.get("objective");
        String status = (String) projectRow.get("status");
        LocalDate committedDeadline = projectRow.get("committed_deadline") instanceof Date d ? d.toLocalDate() : null;

        // Fetch published milestones
        List<PublishedMilestoneResponse> publishedMilestones = jdbcTemplate.query("""
                SELECT id, project_id, code, name, description, due_date, forecast_date, status, acceptance_status,
                       published_to_client, accepted_by, accepted_at, version
                FROM milestones
                WHERE project_id = ? AND published_to_client = true
                ORDER BY due_date ASC
                """,
                (rs, rowNum) -> new PublishedMilestoneResponse(
                        UUID.fromString(rs.getString("id")),
                        UUID.fromString(rs.getString("project_id")),
                        rs.getString("code"),
                        rs.getString("name"),
                        rs.getString("description"),
                        rs.getDate("due_date") != null ? rs.getDate("due_date").toLocalDate() : null,
                        rs.getDate("forecast_date") != null ? rs.getDate("forecast_date").toLocalDate() : null,
                        rs.getString("status"),
                        rs.getString("acceptance_status"),
                        rs.getBoolean("published_to_client"),
                        rs.getString("accepted_by") != null ? UUID.fromString(rs.getString("accepted_by")) : null,
                        rs.getTimestamp("accepted_at") != null ? rs.getTimestamp("accepted_at").toInstant() : null,
                        rs.getLong("version")
                ),
                projectId
        );

        int acceptedMilestonesCount = (int) publishedMilestones.stream()
                .filter(m -> "ACCEPTED".equalsIgnoreCase(m.acceptanceStatus()))
                .count();

        // Fetch published reports visible to client
        List<PublishedReportResponse> publishedReports = jdbcTemplate.query("""
                SELECT id, project_id, type, period_start, period_end, status, published_at,
                       CASE WHEN jsonb_typeof(content -> 'clientSummary') = 'string'
                            THEN content ->> 'clientSummary' END AS client_summary
                FROM reports
                WHERE project_id = ? AND visible_to_client = true AND status = 'PUBLISHED'
                ORDER BY period_end DESC
                """,
                (rs, rowNum) -> new PublishedReportResponse(
                        UUID.fromString(rs.getString("id")),
                        UUID.fromString(rs.getString("project_id")),
                        rs.getString("type"),
                        rs.getDate("period_start") != null ? rs.getDate("period_start").toLocalDate() : null,
                        rs.getDate("period_end") != null ? rs.getDate("period_end").toLocalDate() : null,
                        rs.getString("status"),
                        rs.getTimestamp("published_at") != null ? rs.getTimestamp("published_at").toInstant() : null,
                        publishedSummary(rs.getString("client_summary"))
                ),
                projectId
        );

        ClientDeliveryProgressResponse deliveryProgress = computeDeliveryProgress(
                projectId,
                publishedMilestones,
                acceptedMilestonesCount
        );

        ClientProjectOverviewResponse overview = new ClientProjectOverviewResponse(
                projectId,
                projectName,
                projectKey,
                null,
                objective,
                status,
                null,
                committedDeadline,
                publishedMilestones.size(),
                acceptedMilestonesCount,
                publishedReports.size(),
                publishedMilestones,
                publishedReports,
                deliveryProgress
        );
        if (summaryCache != null) {
            summaryCache.put(cacheKey, overview);
        }
        return overview;
    }

    @Transactional(readOnly = true)
    public ClientPortfolioResponse getClientPortfolio(SessionService.Principal principal) {
        accessPolicy.requireStandardUser(principal);
        boolean clientOnly = accessPolicy.isClientOnlyAccount(principal.userId());
        List<ClientPortfolioResponse.ClientContractSummary> contracts = jdbcTemplate.query("""
                SELECT w.id AS workspace_id,
                       w.slug AS workspace_slug,
                       w.name AS workspace_name,
                       p.id AS project_id,
                       p.project_key,
                       p.name AS project_name,
                       p.objective,
                       p.status,
                       p.committed_deadline,
                       (SELECT COUNT(*) FROM milestones m WHERE m.project_id = p.id AND m.published_to_client = true) AS published_milestones,
                       (SELECT COUNT(*) FROM milestones m WHERE m.project_id = p.id AND m.published_to_client = true AND m.acceptance_status = 'ACCEPTED') AS accepted_milestones,
                       (SELECT COUNT(*) FROM milestones m WHERE m.project_id = p.id AND m.published_to_client = true AND m.acceptance_status = 'PENDING_REVIEW') AS pending_review,
                       (SELECT COUNT(*) FROM reports rep WHERE rep.project_id = p.id AND rep.visible_to_client = true AND rep.status = 'PUBLISHED') AS published_reports
                FROM projects p
                JOIN workspaces w ON w.id = p.workspace_id AND w.status IN ('ACTIVE', 'SETUP_INCOMPLETE')
                JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ? AND wm.status = 'ACTIVE'
                JOIN project_members pm ON pm.project_id = p.id AND pm.workspace_id = w.id AND pm.user_id = wm.user_id AND pm.status = 'ACTIVE'
                JOIN project_member_roles r ON r.project_id = p.id AND r.project_member_id = pm.id AND r.revoked_at IS NULL AND r.role = 'CLIENT'
                ORDER BY p.committed_deadline ASC NULLS LAST, p.name ASC
                """,
                (rs, rowNum) -> {
                    int published = rs.getInt("published_milestones");
                    int accepted = rs.getInt("accepted_milestones");
                    int completionPct = published > 0 ? (int) Math.round(accepted * 100.0 / published) : 0;
                    return new ClientPortfolioResponse.ClientContractSummary(
                            UUID.fromString(rs.getString("workspace_id")),
                            rs.getString("workspace_slug"),
                            rs.getString("workspace_name"),
                            UUID.fromString(rs.getString("project_id")),
                            rs.getString("project_key"),
                            rs.getString("project_name"),
                            rs.getString("objective"),
                            rs.getString("status"),
                            rs.getDate("committed_deadline") != null ? rs.getDate("committed_deadline").toLocalDate() : null,
                            published,
                            accepted,
                            rs.getInt("pending_review"),
                            rs.getInt("published_reports"),
                            completionPct
                    );
                },
                principal.userId()
        );
        return new ClientPortfolioResponse(clientOnly, contracts);
    }

    private ClientDeliveryProgressResponse computeDeliveryProgress(
            UUID projectId,
            List<PublishedMilestoneResponse> publishedMilestones,
            int acceptedMilestonesCount) {

        record Counts(int completed, int inVerification, int inProgress, int planned) {}

        Map<UUID, Counts> countsByMilestone = new HashMap<>();
        List<Map.Entry<UUID, Counts>> rows = jdbcTemplate.query("""
                SELECT m.id AS milestone_id,
                       COUNT(*) FILTER (WHERE wi.status = 'DONE') AS completed_count,
                       COUNT(*) FILTER (WHERE wi.status = 'IN_REVIEW') AS verification_count,
                       COUNT(*) FILTER (WHERE wi.status = 'IN_PROGRESS') AS in_progress_count,
                       COUNT(*) FILTER (WHERE wi.status = 'TO_DO') AS planned_count
                FROM work_items wi
                JOIN milestones m ON wi.project_id = m.project_id AND wi.milestone_id = m.id
                WHERE wi.project_id = ? AND wi.deleted_at IS NULL AND m.published_to_client = true
                GROUP BY m.id
                """,
                (rs, rowNum) -> Map.entry(
                        UUID.fromString(rs.getString("milestone_id")),
                        new Counts(
                                rs.getInt("completed_count"),
                                rs.getInt("verification_count"),
                                rs.getInt("in_progress_count"),
                                rs.getInt("planned_count")
                        )
                ),
                projectId
        );
        if (rows != null) {
            for (var entry : rows) {
                countsByMilestone.put(entry.getKey(), entry.getValue());
            }
        }

        int totalDeliverables = 0;
        int completedDeliverables = 0;
        int inVerificationDeliverables = 0;
        int inProgressDeliverables = 0;
        int plannedDeliverables = 0;
        int milestoneProgressSum = 0;

        List<ClientDeliveryProgressResponse.MilestoneDeliveryBreakdown> breakdowns = new ArrayList<>(publishedMilestones.size());
        for (PublishedMilestoneResponse m : publishedMilestones) {
            Counts c = countsByMilestone.getOrDefault(m.id(), new Counts(0, 0, 0, 0));
            int total = c.completed() + c.inVerification() + c.inProgress() + c.planned();
            boolean accepted = "ACCEPTED".equalsIgnoreCase(m.acceptanceStatus()) || "ACCEPTED".equalsIgnoreCase(m.status());
            int progressPct;
            if (accepted) {
                progressPct = 100;
            } else if (total > 0) {
                progressPct = (int) Math.min(99, Math.round(
                        (c.completed() * 100.0 + c.inVerification() * 75.0 + c.inProgress() * 45.0) / total
                ));
            } else {
                progressPct = fallbackMilestoneProgress(m.status(), m.acceptanceStatus());
            }

            totalDeliverables += total;
            completedDeliverables += c.completed();
            inVerificationDeliverables += c.inVerification();
            inProgressDeliverables += c.inProgress();
            plannedDeliverables += c.planned();
            milestoneProgressSum += progressPct;

            breakdowns.add(new ClientDeliveryProgressResponse.MilestoneDeliveryBreakdown(
                    m.id(),
                    m.code(),
                    m.name(),
                    m.status(),
                    m.acceptanceStatus(),
                    total,
                    c.completed(),
                    c.inVerification(),
                    c.inProgress(),
                    c.planned(),
                    progressPct
            ));
        }

        int contractAcceptancePct = publishedMilestones.isEmpty()
                ? 0
                : (int) Math.round(acceptedMilestonesCount * 100.0 / publishedMilestones.size());
        int deliveryCompletionPct;
        if (totalDeliverables > 0) {
            deliveryCompletionPct = (int) Math.round(
                    (completedDeliverables * 100.0 + inVerificationDeliverables * 75.0 + inProgressDeliverables * 45.0)
                            / totalDeliverables
            );
        } else if (!publishedMilestones.isEmpty()) {
            deliveryCompletionPct = (int) Math.round((double) milestoneProgressSum / publishedMilestones.size());
        } else {
            deliveryCompletionPct = 0;
        }

        return new ClientDeliveryProgressResponse(
                totalDeliverables,
                completedDeliverables,
                inVerificationDeliverables,
                inProgressDeliverables,
                plannedDeliverables,
                deliveryCompletionPct,
                contractAcceptancePct,
                List.copyOf(breakdowns)
        );
    }

    private static int fallbackMilestoneProgress(String status, String acceptanceStatus) {
        if ("PENDING_REVIEW".equalsIgnoreCase(acceptanceStatus) || "READY_FOR_ACCEPTANCE".equalsIgnoreCase(status)) {
            return 85;
        }
        if ("CHANGES_REQUESTED".equalsIgnoreCase(acceptanceStatus)) {
            return 70;
        }
        if ("IN_PROGRESS".equalsIgnoreCase(status)) {
            return 50;
        }
        if ("AT_RISK".equalsIgnoreCase(status) || "DELAYED".equalsIgnoreCase(status)) {
            return 45;
        }
        return 0;
    }

    @Transactional(readOnly = true)
    public List<PublishedMilestoneResponse> listPublishedMilestones(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {

        accessPolicy.requireProjectMember(principal, workspaceId, projectId);

        return jdbcTemplate.query("""
                SELECT id, project_id, code, name, description, due_date, forecast_date, status, acceptance_status,
                       published_to_client, accepted_by, accepted_at, version
                FROM milestones
                WHERE project_id = ? AND published_to_client = true
                ORDER BY due_date ASC
                """,
                (rs, rowNum) -> new PublishedMilestoneResponse(
                        UUID.fromString(rs.getString("id")),
                        UUID.fromString(rs.getString("project_id")),
                        rs.getString("code"),
                        rs.getString("name"),
                        rs.getString("description"),
                        rs.getDate("due_date") != null ? rs.getDate("due_date").toLocalDate() : null,
                        rs.getDate("forecast_date") != null ? rs.getDate("forecast_date").toLocalDate() : null,
                        rs.getString("status"),
                        rs.getString("acceptance_status"),
                        rs.getBoolean("published_to_client"),
                        rs.getString("accepted_by") != null ? UUID.fromString(rs.getString("accepted_by")) : null,
                        rs.getTimestamp("accepted_at") != null ? rs.getTimestamp("accepted_at").toInstant() : null,
                        rs.getLong("version")
                ),
                projectId
        );
    }

    public MilestoneReviewReceiptResponse reviewMilestone(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID milestoneId,
            String decision,
            String comments) {

        // Caller MUST hold the CLIENT role
        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.CLIENT);

        Milestone milestone = milestoneRepository.findByIdAndProjectId(milestoneId, projectId)
                .orElseThrow(() -> ClientPortalException.notFound("Milestone not found: " + milestoneId));

        if (!Boolean.TRUE.equals(milestone.getPublishedToClient())) {
            throw ClientPortalException.notPublished("Milestone is not published to client: " + milestoneId);
        }

        String normDecision = decision != null ? decision.trim().toUpperCase(Locale.ROOT) : "";
        if (!"ACCEPTED".equals(normDecision) && !"CHANGES_REQUESTED".equals(normDecision)) {
            throw ClientPortalException.invalidDecision("Decision must be ACCEPTED or CHANGES_REQUESTED, got: " + decision);
        }

        if (milestone.getAcceptanceStatus() == Milestone.AcceptanceStatus.ACCEPTED) {
            throw ClientPortalException.milestoneNotEditable();
        }
        if ("CHANGES_REQUESTED".equals(normDecision) && (comments == null || comments.isBlank())) {
            throw ClientPortalException.invalidDecision("Describe the requested changes");
        }

        Instant now = Instant.now();
        List<Object> history = milestone.getAcceptanceHistory() != null
                ? new ArrayList<>(milestone.getAcceptanceHistory())
                : new ArrayList<>();

        Map<String, Object> historyEntry = new LinkedHashMap<>();
        historyEntry.put("decision", normDecision);
        historyEntry.put("actorId", principal.userId().toString());
        historyEntry.put("comments", comments != null ? comments : "");
        historyEntry.put("timestamp", now.toString());
        history.add(historyEntry);
        milestone.setAcceptanceHistory(history);

        if ("ACCEPTED".equals(normDecision)) {
            milestone.setStatus(Milestone.Status.ACCEPTED);
            milestone.setAcceptanceStatus(Milestone.AcceptanceStatus.ACCEPTED);
            milestone.setAcceptedBy(principal.userId());
            milestone.setAcceptedAt(now);
        } else {
            milestone.setAcceptanceStatus(Milestone.AcceptanceStatus.CHANGES_REQUESTED);
        }

        milestoneRepository.save(milestone);
        evictProjectCaches(projectId);

        return new MilestoneReviewReceiptResponse(
                milestone.getId(),
                normDecision,
                milestone.getStatus().name(),
                milestone.getAcceptanceStatus().name(),
                principal.userId(),
                now,
                comments
        );
    }

    @Transactional(readOnly = true)
    public List<PublishedMilestoneResponse> listProjectMilestones(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {
        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        return milestoneRepository.findByProjectIdOrderByDueDateAsc(projectId).stream()
                .map(PublishedMilestoneResponse::from)
                .toList();
    }

    public PublishedMilestoneResponse createProjectMilestone(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            CreateProjectMilestoneRequest request) {
        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        Milestone milestone = new Milestone();
        milestone.setProjectId(projectId);
        milestone.setCode(request.code());
        milestone.setName(request.name().trim());
        milestone.setDescription(request.description());
        milestone.setDueDate(request.dueDate());
        return PublishedMilestoneResponse.from(milestoneRepository.save(milestone));
    }

    public PublishedMilestoneResponse updateProjectMilestone(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID milestoneId,
            UpdateProjectMilestoneRequest request) {
        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        Milestone milestone = milestoneRepository.findByIdAndProjectId(milestoneId, projectId)
                .orElseThrow(() -> ClientPortalException.notFound("Milestone not found: " + milestoneId));
        if (!Objects.equals(milestone.getVersion(), request.expectedVersion())) {
            throw ClientPortalException.milestoneVersionConflict();
        }
        if (Boolean.TRUE.equals(milestone.getPublishedToClient())
                || milestone.getStatus() != Milestone.Status.PLANNED
                || milestone.getAcceptanceStatus() != Milestone.AcceptanceStatus.NOT_SUBMITTED) {
            throw ClientPortalException.milestoneNotEditable();
        }
        milestone.setName(request.name().trim());
        milestone.setDescription(request.description());
        milestone.setDueDate(request.dueDate());
        try {
            milestoneRepository.flush();
        } catch (OptimisticLockingFailureException ex) {
            throw ClientPortalException.milestoneVersionConflict();
        }
        return PublishedMilestoneResponse.from(milestone);
    }

    public PublishedMilestoneResponse publishMilestone(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID milestoneId,
            boolean publish,
            Long expectedVersion) {

        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);

        Milestone milestone = milestoneRepository.findByIdAndProjectId(milestoneId, projectId)
                .orElseThrow(() -> ClientPortalException.notFound("Milestone not found: " + milestoneId));

        if (expectedVersion != null && !Objects.equals(milestone.getVersion(), expectedVersion)) {
            throw ClientPortalException.milestoneVersionConflict();
        }

        milestone.setPublishedToClient(publish);
        try {
            milestoneRepository.flush();
        } catch (OptimisticLockingFailureException ex) {
            throw ClientPortalException.milestoneVersionConflict();
        }
        evictProjectCaches(projectId);
        return PublishedMilestoneResponse.from(milestone);
    }

    private static Map<String, Object> publishedSummary(String summary) {
        return summary == null || summary.isBlank() ? Map.of() : Map.of("summary", summary);
    }

    private void evictProjectCaches(UUID projectId) {
        if (cacheEvictor != null) {
            cacheEvictor.evictProjectCaches(projectId);
        }
    }
}
