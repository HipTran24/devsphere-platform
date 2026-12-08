package com.project.devsphere.administration.application;

import com.project.devsphere.administration.api.dto.AdminPageResponse;
import com.project.devsphere.administration.api.dto.AdminWebhookEventResponse;
import com.project.devsphere.administration.api.dto.AdminWebhookStatsResponse;
import com.project.devsphere.gitintegration.domain.GitHubEvent;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.operations.application.OutboxService;
import com.project.devsphere.operations.application.handlers.WebhookRetryJobHandler;
import com.project.devsphere.operations.domain.BackgroundJob;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * System-admin queries and operator retry controls over {@code github_events} and
 * {@code github_repositories}. Raw webhook payload JSON is never returned.
 */
@Service
public class AdminWebhookService {

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final OutboxService outboxService;
    private final AuditLogService auditLogService;
    private final AccessPolicy accessPolicy;

    public AdminWebhookService(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            OutboxService outboxService,
            AuditLogService auditLogService,
            AccessPolicy accessPolicy) {
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.transactionTemplate = Objects.requireNonNull(transactionTemplate, "transactionTemplate must not be null");
        this.outboxService = Objects.requireNonNull(outboxService, "outboxService must not be null");
        this.auditLogService = Objects.requireNonNull(auditLogService, "auditLogService must not be null");
        this.accessPolicy = Objects.requireNonNull(accessPolicy, "accessPolicy must not be null");
    }

    public AdminPageResponse<AdminWebhookEventResponse> listEvents(
            int page,
            int size,
            GitHubEvent.ProcessStatus status,
            String eventType,
            UUID repositoryId,
            UUID workspaceId,
            UUID projectId,
            String deliveryId,
            Instant from,
            Instant to) {

        if (page < 0 || page > 10000) {
            throw AdminException.validationFailed("Page index out of bounds (0..10000)");
        }
        if (size < 1 || size > 100) {
            throw AdminException.validationFailed("Page size out of bounds (1..100)");
        }
        if (from != null && to != null && from.isAfter(to)) {
            throw AdminException.validationFailed("'from' timestamp must not be after 'to' timestamp");
        }

        List<String> whereClauses = new ArrayList<>();
        List<Object> params = new ArrayList<>();

        if (status != null) {
            whereClauses.add("e.process_status = ?");
            params.add(status.name());
        }
        if (eventType != null && !eventType.isBlank()) {
            whereClauses.add("e.event_type = ?");
            params.add(eventType.strip());
        }
        if (repositoryId != null) {
            whereClauses.add("e.repository_id = ?");
            params.add(repositoryId);
        }
        if (workspaceId != null) {
            whereClauses.add("r.workspace_id = ?");
            params.add(workspaceId);
        }
        if (projectId != null) {
            whereClauses.add("e.project_id = ?");
            params.add(projectId);
        }
        if (deliveryId != null && !deliveryId.isBlank()) {
            whereClauses.add("e.delivery_id = ?");
            params.add(deliveryId.strip());
        }
        if (from != null) {
            whereClauses.add("e.received_at >= ?");
            params.add(from.atOffset(ZoneOffset.UTC));
        }
        if (to != null) {
            whereClauses.add("e.received_at <= ?");
            params.add(to.atOffset(ZoneOffset.UTC));
        }

        String whereSql = whereClauses.isEmpty() ? "" : " WHERE " + String.join(" AND ", whereClauses);
        String fromJoinSql = " FROM github_events e JOIN github_repositories r ON r.id = e.repository_id AND r.project_id = e.project_id";

        Long totalObj = jdbcTemplate.queryForObject(
                "SELECT count(*)" + fromJoinSql + whereSql,
                Long.class,
                params.toArray()
        );
        long totalElements = totalObj != null ? totalObj : 0L;
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / size);

        String selectSql = """
                SELECT e.id, r.workspace_id, e.project_id, e.repository_id, r.full_name AS repository_full_name,
                       e.delivery_id, e.event_type, e.action, e.process_status, e.attempts,
                       e.received_at, e.processed_at, e.created_at, e.updated_at
                """ + fromJoinSql + whereSql + " ORDER BY e.received_at DESC, e.id ASC LIMIT ? OFFSET ?";

        List<Object> queryParams = new ArrayList<>(params);
        queryParams.add(size);
        queryParams.add(page * size);

        List<AdminWebhookEventResponse> items = jdbcTemplate.query(
                selectSql,
                (rs, rowNum) -> mapEvent(rs),
                queryParams.toArray()
        );

        return new AdminPageResponse<>(items, page, size, totalElements, totalPages, from, to);
    }

    public AdminWebhookStatsResponse getStats() {
        Map<String, Long> countsByStatus = new LinkedHashMap<>();
        for (GitHubEvent.ProcessStatus processStatus : GitHubEvent.ProcessStatus.values()) {
            countsByStatus.put(processStatus.name(), 0L);
        }
        jdbcTemplate.query("SELECT process_status, count(*) AS cnt FROM github_events GROUP BY process_status", rs -> {
            countsByStatus.put(rs.getString("process_status"), rs.getLong("cnt"));
        });
        long totalEvents = countsByStatus.values().stream().mapToLong(Long::longValue).sum();
        long failedEvents = countsByStatus.getOrDefault(GitHubEvent.ProcessStatus.FAILED.name(), 0L);

        Map<String, Object> repoStats = jdbcTemplate.queryForMap("""
                SELECT count(*) FILTER (WHERE active) AS active_repos,
                       count(*) FILTER (WHERE active AND (last_synced_at IS NULL OR last_synced_at < clock_timestamp() - interval '24 hours')) AS stale_repos
                FROM github_repositories
                """);
        long activeRepositories = ((Number) repoStats.get("active_repos")).longValue();
        long staleRepositories = ((Number) repoStats.get("stale_repos")).longValue();

        Timestamp oldestFailedTs = jdbcTemplate.queryForObject(
                "SELECT min(received_at) FROM github_events WHERE process_status = 'FAILED'",
                Timestamp.class
        );
        Instant oldestFailedAt = oldestFailedTs != null ? oldestFailedTs.toInstant() : null;

        return new AdminWebhookStatsResponse(
                countsByStatus,
                totalEvents,
                failedEvents,
                activeRepositories,
                staleRepositories,
                oldestFailedAt,
                Instant.now()
        );
    }

    public AdminWebhookEventResponse retryEvent(SessionService.Principal principal, UUID eventId) {
        if (principal == null) {
            throw AdminException.unauthorized("Authentication required");
        }
        if (eventId == null) {
            throw AdminException.validationFailed("eventId is required");
        }
        accessPolicy.requireSystemAdmin(principal);

        return transactionTemplate.execute(status -> {
            List<LockedEvent> locked = jdbcTemplate.query("""
                    SELECT e.id, r.workspace_id, e.project_id, e.repository_id, r.full_name AS repository_full_name,
                           e.delivery_id, e.event_type, e.action, e.process_status, e.attempts, e.version
                    FROM github_events e
                    JOIN github_repositories r ON r.id = e.repository_id AND r.project_id = e.project_id
                    WHERE e.id = ?
                    FOR UPDATE OF e
                    """,
                    (rs, rowNum) -> new LockedEvent(
                            (UUID) rs.getObject("id"),
                            (UUID) rs.getObject("workspace_id"),
                            (UUID) rs.getObject("project_id"),
                            (UUID) rs.getObject("repository_id"),
                            rs.getString("repository_full_name"),
                            rs.getString("delivery_id"),
                            rs.getString("event_type"),
                            rs.getString("action"),
                            GitHubEvent.ProcessStatus.valueOf(rs.getString("process_status")),
                            rs.getInt("attempts"),
                            rs.getLong("version")
                    ),
                    eventId
            );
            if (locked.isEmpty()) {
                throw AdminException.notFound("GitHub webhook event not found");
            }
            LockedEvent event = locked.get(0);
            if (event.processStatus() != GitHubEvent.ProcessStatus.FAILED) {
                throw AdminException.stateTransitionInvalid("Only FAILED webhook events can be retried");
            }

            int updated = jdbcTemplate.update("""
                    UPDATE github_events
                    SET process_status = 'RECEIVED',
                        attempts = 0,
                        processed_at = NULL,
                        updated_at = clock_timestamp(),
                        version = version + 1
                    WHERE id = ? AND process_status = 'FAILED'
                    """, eventId);
            if (updated == 0) {
                throw AdminException.stateTransitionInvalid("Webhook event state changed concurrently");
            }

            String idempotencyKey = OutboxService.idempotencyKey(
                    "admin-webhook-retry",
                    eventId.toString(),
                    "v" + event.version()
            );
            OutboxService.EnqueueResult enqueued = outboxService.enqueueJob(new OutboxService.EnqueueRequest(
                    BackgroundJob.JobKind.WEBHOOK_RETRY,
                    event.workspaceId(),
                    event.projectId(),
                    principal.userId(),
                    idempotencyKey,
                    Map.of("githubEventId", eventId.toString()),
                    null
            ));

            auditLogService.record(new AuditLogService.AuditEvent(
                    event.workspaceId(),
                    event.projectId(),
                    principal.userId(),
                    "WEBHOOK_EVENT_RETRIED",
                    "github_event",
                    eventId,
                    Map.of("processStatus", event.processStatus().name(), "attempts", event.attempts()),
                    Map.of("processStatus", GitHubEvent.ProcessStatus.RECEIVED.name(), "attempts", 0),
                    Map.of("jobId", enqueued.jobId().toString(), "deliveryId", event.deliveryId())
            ));

            return jdbcTemplate.queryForObject("""
                    SELECT e.id, r.workspace_id, e.project_id, e.repository_id, r.full_name AS repository_full_name,
                           e.delivery_id, e.event_type, e.action, e.process_status, e.attempts,
                           e.received_at, e.processed_at, e.created_at, e.updated_at
                    FROM github_events e
                    JOIN github_repositories r ON r.id = e.repository_id AND r.project_id = e.project_id
                    WHERE e.id = ?
                    """, (rs, rowNum) -> mapEvent(rs), eventId);
        });
    }

    private static AdminWebhookEventResponse mapEvent(ResultSet rs) throws SQLException {
        return new AdminWebhookEventResponse(
                (UUID) rs.getObject("id"),
                (UUID) rs.getObject("workspace_id"),
                (UUID) rs.getObject("project_id"),
                (UUID) rs.getObject("repository_id"),
                rs.getString("repository_full_name"),
                rs.getString("delivery_id"),
                rs.getString("event_type"),
                rs.getString("action"),
                rs.getString("process_status"),
                rs.getInt("attempts"),
                WebhookRetryJobHandler.MAX_EVENT_ATTEMPTS,
                getInstant(rs, "received_at"),
                getInstant(rs, "processed_at"),
                getInstant(rs, "created_at"),
                getInstant(rs, "updated_at")
        );
    }

    private static Instant getInstant(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts != null ? ts.toInstant() : null;
    }

    private record LockedEvent(
            UUID id,
            UUID workspaceId,
            UUID projectId,
            UUID repositoryId,
            String repositoryFullName,
            String deliveryId,
            String eventType,
            String action,
            GitHubEvent.ProcessStatus processStatus,
            int attempts,
            long version
    ) {}
}
