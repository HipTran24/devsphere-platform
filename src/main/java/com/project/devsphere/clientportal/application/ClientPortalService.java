package com.project.devsphere.clientportal.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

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
import org.springframework.http.HttpStatus;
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

    private static final ObjectMapper PUBLICATION_JSON = new ObjectMapper();
    private static final Map<String, Object> LEGACY_PUBLICATION = Map.of("summary", "Published Report");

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

        accessPolicy.requireProjectAccess(principal, workspaceId, projectId);

        Cache summaryCache = cacheManager != null
                ? cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY)
                : null;
        String cacheKey = projectId.toString();
        if (summaryCache != null) {
            ClientProjectOverviewResponse cached = summaryCache.get(cacheKey, ClientProjectOverviewResponse.class);
            if (cached != null) {
                return new ClientProjectOverviewResponse(cached.projectId(), cached.projectName(), cached.projectKey(),
                        null, null, cached.status(), cached.plannedStart(), cached.committedDeadline(),
                        cached.publishedMilestonesCount(), cached.acceptedMilestonesCount(), cached.publishedReportsCount(),
                        cached.milestones(), cached.reports());
            }
        }

        // Fetch high-level project information only (Zero Data Leak: no git, no PRs, no CI, no capacity)
        Map<String, Object> projectRow = jdbcTemplate.queryForMap("""
                SELECT name, project_key, status, planned_start, committed_deadline
                FROM projects
                WHERE id = ? AND workspace_id = ?
                """, projectId, workspaceId);

        String projectName = (String) projectRow.get("name");
        String projectKey = (String) projectRow.get("project_key");
        String status = (String) projectRow.get("status");
        LocalDate plannedStart = projectRow.get("planned_start") instanceof Date d ? d.toLocalDate() : null;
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
                        rs.getLong("version"), null
                ),
                projectId
        );

        int acceptedMilestonesCount = (int) publishedMilestones.stream()
                .filter(m -> "ACCEPTED".equalsIgnoreCase(m.acceptanceStatus()))
                .count();

        // Fetch published reports visible to client
        List<PublishedReportResponse> publishedReports = jdbcTemplate.query("""
                SELECT id, project_id, type, period_start, period_end, status, published_at, client_publication
                FROM reports
                WHERE project_id = ? AND visible_to_client = true AND status = 'PUBLISHED'
                  AND (client_publication ->> 'kind') IS DISTINCT FROM 'CLIENT_BRIEF'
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
                        parsePublication(rs.getString("client_publication"))
                ),
                projectId
        );

        ClientProjectOverviewResponse overview = new ClientProjectOverviewResponse(
                projectId,
                projectName,
                projectKey,
                null,
                null,
                status,
                plannedStart,
                committedDeadline,
                publishedMilestones.size(),
                acceptedMilestonesCount,
                publishedReports.size(),
                publishedMilestones,
                publishedReports
        );
        if (summaryCache != null) {
            summaryCache.put(cacheKey, overview);
        }
        return overview;
    }

    @Transactional(readOnly = true)
    public List<PublishedMilestoneResponse> listPublishedMilestones(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {

        accessPolicy.requireProjectAccess(principal, workspaceId, projectId);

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
                        rs.getLong("version"), null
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
        return reviewMilestone(principal, workspaceId, projectId, milestoneId, decision, comments, null);
    }

    public MilestoneReviewReceiptResponse reviewMilestone(
            SessionService.Principal principal, UUID workspaceId, UUID projectId, UUID milestoneId,
            String decision, String comments, Long expectedVersion) {

        // Caller MUST hold the CLIENT role
        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.CLIENT);

        Milestone milestone = milestoneRepository.findByIdAndProjectId(milestoneId, projectId)
                .orElseThrow(() -> ClientPortalException.notFound("Milestone not found: " + milestoneId));

        if (!Boolean.TRUE.equals(milestone.getPublishedToClient())) {
            throw ClientPortalException.notPublished("Milestone is not published to client: " + milestoneId);
        }
        List<Object> history = acceptanceHistory(milestone);
        boolean versionedSubmission = history.stream().anyMatch(entry ->
                entry instanceof Map<?, ?> review && "SUBMITTED".equals(review.get("decision")));
        if ((versionedSubmission || expectedVersion != null) && !Objects.equals(milestone.getVersion(), expectedVersion)) {
            throw ClientPortalException.milestoneVersionConflict();
        }

        String normDecision = decision != null ? decision.trim().toUpperCase(Locale.ROOT) : "";
        if (!"ACCEPTED".equals(normDecision) && !"CHANGES_REQUESTED".equals(normDecision)) {
            throw ClientPortalException.invalidDecision("Decision must be ACCEPTED or CHANGES_REQUESTED, got: " + decision);
        }
        if (milestone.getAcceptanceStatus() != Milestone.AcceptanceStatus.PENDING_REVIEW
                && (milestone.getAcceptanceStatus() != Milestone.AcceptanceStatus.NOT_SUBMITTED
                    || milestone.getStatus() != Milestone.Status.READY_FOR_ACCEPTANCE)) {
            throw new ClientPortalException(HttpStatus.CONFLICT, "MILESTONE_NOT_IN_REVIEW", "This milestone is not awaiting client review.");
        }
        if ("CHANGES_REQUESTED".equals(normDecision) && (comments == null || comments.isBlank())) {
            throw ClientPortalException.invalidDecision("Describe the changes you need.");
        }

        Instant now = Instant.now();
        Map<String, Object> historyEntry = new LinkedHashMap<>();
        historyEntry.put("decision", normDecision);
        historyEntry.put("milestoneVersion", Objects.toString(milestone.getVersion(), null));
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

        try {
            milestoneRepository.save(milestone);
            milestoneRepository.flush();
        } catch (OptimisticLockingFailureException exception) {
            throw ClientPortalException.milestoneVersionConflict();
        }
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
        boolean draft = !Boolean.TRUE.equals(milestone.getPublishedToClient())
                && milestone.getStatus() == Milestone.Status.PLANNED
                && milestone.getAcceptanceStatus() == Milestone.AcceptanceStatus.NOT_SUBMITTED;
        boolean revision = Boolean.TRUE.equals(milestone.getPublishedToClient())
                && milestone.getAcceptanceStatus() == Milestone.AcceptanceStatus.CHANGES_REQUESTED;
        String name = request.name().trim();
        if (!draft && (!revision || !Objects.equals(milestone.getName(), name)
                || !Objects.equals(milestone.getDueDate(), request.dueDate()))) {
            throw ClientPortalException.milestoneNotEditable();
        }
        milestone.setName(name);
        milestone.setDescription(request.description());
        milestone.setDueDate(request.dueDate());
        try {
            milestoneRepository.flush();
        } catch (OptimisticLockingFailureException ex) {
            throw ClientPortalException.milestoneVersionConflict();
        }
        if (revision) {
            evictProjectCaches(projectId);
        }
        return PublishedMilestoneResponse.from(milestone);
    }

    public PublishedMilestoneResponse publishMilestone(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID milestoneId,
            boolean publish,
            Long expectedVersion,
            boolean submitForReview) {

        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);

        Milestone milestone = milestoneRepository.findByIdAndProjectId(milestoneId, projectId)
                .orElseThrow(() -> ClientPortalException.notFound("Milestone not found: " + milestoneId));

        if (expectedVersion != null && !Objects.equals(milestone.getVersion(), expectedVersion)) {
            throw ClientPortalException.milestoneVersionConflict();
        }

        if (submitForReview) {
            if (!publish || expectedVersion == null) {
                throw ClientPortalException.invalidDecision("Publish the milestone and provide its current version to request review.");
            }
            if (milestone.getAcceptanceStatus() != Milestone.AcceptanceStatus.NOT_SUBMITTED
                    && milestone.getAcceptanceStatus() != Milestone.AcceptanceStatus.CHANGES_REQUESTED) {
                throw new ClientPortalException(HttpStatus.CONFLICT, "MILESTONE_REVIEW_ALREADY_STARTED",
                        "This milestone is already awaiting review or has been accepted.");
            }
            List<Object> history = acceptanceHistory(milestone);
            Map<String, Object> submission = new LinkedHashMap<>();
            submission.put("decision", "SUBMITTED");
            submission.put("actorId", principal.userId().toString());
            submission.put("timestamp", Instant.now().toString());
            // The audit object is untyped JSON. Store the version as text so numeric coercion
            // on reload does not make Hibernate flush the same revision a second time.
            submission.put("milestoneVersion", Long.toString(expectedVersion + 1));
            submission.put("name", milestone.getName());
            submission.put("description", milestone.getDescription());
            submission.put("dueDate", milestone.getDueDate().toString());
            history.add(submission);
            milestone.setAcceptanceHistory(history);
            milestone.setStatus(Milestone.Status.READY_FOR_ACCEPTANCE);
            milestone.setAcceptanceStatus(Milestone.AcceptanceStatus.PENDING_REVIEW);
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

    private List<Object> acceptanceHistory(Milestone milestone) {
        return milestone.getAcceptanceHistory() == null
                ? new ArrayList<>() : new ArrayList<>(milestone.getAcceptanceHistory());
    }

    private Map<String, Object> parsePublication(String publication) {
        if (publication == null) {
            return LEGACY_PUBLICATION;
        }
        try {
            return PUBLICATION_JSON.readValue(publication, new TypeReference<>() {});
        } catch (JsonProcessingException ex) {
            return LEGACY_PUBLICATION;
        }
    }

    private void evictProjectCaches(UUID projectId) {
        if (cacheEvictor != null) {
            cacheEvictor.evictProjectCaches(projectId);
        }
    }
}
