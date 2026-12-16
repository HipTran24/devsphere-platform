package com.project.devsphere.administration.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.administration.api.dto.AdminAuditLogResponse;
import com.project.devsphere.administration.api.dto.AdminOverviewResponse;
import com.project.devsphere.administration.api.dto.AdminPageResponse;
import com.project.devsphere.administration.api.dto.AdminSessionRevokeResponse;
import com.project.devsphere.administration.api.dto.AdminUserDetailResponse;
import com.project.devsphere.administration.api.dto.AdminUserResponse;
import com.project.devsphere.administration.api.dto.AdminUserSessionResponse;
import com.project.devsphere.administration.api.dto.UserStatusUpdateRequest;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.User;
import com.project.devsphere.operations.api.dto.AuditSummaryResponse;
import com.project.devsphere.operations.domain.BackgroundJob;
import com.project.devsphere.operations.infrastructure.persistence.JobQueue;
import com.project.devsphere.realtime.application.RealtimeSessionRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;

@Service
public class AccountAdministrationService {

    private static final Map<String, String> USER_SORT_FIELDS = Map.of(
            "createdAt", "created_at",
            "email", "lower(email::text) COLLATE \"C\"",
            "displayName", "display_name",
            "status", "status"
    );

    private static final Map<String, String> AUDIT_SORT_FIELDS = Map.of(
            "occurredAt", "occurred_at",
            "createdAt", "created_at"
    );

    private static final Set<String> WHITELISTED_SAFE_FIELDS = Set.of(
            "status",
            "role",
            "system_role",
            "systemRole",
            "version"
    );

    private static final java.util.regex.Pattern TRACE_ID_PATTERN = java.util.regex.Pattern.compile("^[a-zA-Z0-9._-]{1,64}$");
    private static final int MAX_SUMMARY_GROUPS = 200;
    public static final int MAX_EXPORT_ROWS = 5000;

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final ObjectMapper objectMapper;
    private final AccessPolicy accessPolicy;
    private final ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider;
    private final ObjectProvider<AuditLogService> auditLogServiceProvider;

    public AccountAdministrationService(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            ObjectProvider<ObjectMapper> objectMapperProvider,
            AccessPolicy accessPolicy) {
        this(jdbcTemplate, transactionTemplate, objectMapperProvider, accessPolicy, null, null);
    }

    public AccountAdministrationService(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            ObjectProvider<ObjectMapper> objectMapperProvider,
            AccessPolicy accessPolicy,
            ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider) {
        this(jdbcTemplate, transactionTemplate, objectMapperProvider, accessPolicy, realtimeSessionRegistryProvider, null);
    }

    @Autowired
    public AccountAdministrationService(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            ObjectProvider<ObjectMapper> objectMapperProvider,
            AccessPolicy accessPolicy,
            ObjectProvider<RealtimeSessionRegistry> realtimeSessionRegistryProvider,
            ObjectProvider<AuditLogService> auditLogServiceProvider) {
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = transactionTemplate;
        this.objectMapper = objectMapperProvider != null
                ? objectMapperProvider.getIfAvailable(ObjectMapper::new)
                : new ObjectMapper();
        this.accessPolicy = accessPolicy;
        this.realtimeSessionRegistryProvider = realtimeSessionRegistryProvider;
        this.auditLogServiceProvider = auditLogServiceProvider;
    }

    public AdminPageResponse<AdminUserResponse> getUsers(
            int page,
            int size,
            String keyword,
            User.Status status,
            User.SystemRole systemRole,
            String sort) {

        if (page < 0 || page > 10000) {
            throw AdminException.validationFailed("Page index out of bounds (0..10000)");
        }
        if (size < 1 || size > 100) {
            throw AdminException.validationFailed("Page size out of bounds (1..100)");
        }

        List<String> whereClauses = new ArrayList<>();
        List<Object> params = new ArrayList<>();

        if (keyword != null) {
            if (keyword.codePointCount(0, keyword.length()) > 200) {
                throw AdminException.validationFailed("Keyword exceeds maximum length of 200 code points");
            }
            String trimmed = keyword.strip();
            try {
                if (trimmed.contains("%25") || trimmed.contains("%20") || trimmed.contains("%5F")) {
                    trimmed = java.net.URLDecoder.decode(trimmed, java.nio.charset.StandardCharsets.UTF_8).strip();
                }
            } catch (Exception ignored) {}
            if (!trimmed.isEmpty()) {
                String escaped = escapeSqlLike(trimmed);
                whereClauses.add("(email::text ILIKE ? ESCAPE '!' OR display_name ILIKE ? ESCAPE '!')");
                params.add("%" + escaped + "%");
                params.add("%" + escaped + "%");
            }
        }

        if (status != null) {
            whereClauses.add("status = ?");
            params.add(status.name());
        }

        if (systemRole != null) {
            whereClauses.add("system_role = ?");
            params.add(systemRole.name());
        }

        String whereSql = whereClauses.isEmpty() ? "" : " WHERE " + String.join(" AND ", whereClauses);
        String orderSql = parseAndValidateSort(sort, USER_SORT_FIELDS, "created_at DESC") + ", id ASC";

        String countSql = "SELECT count(*) FROM users" + whereSql;
        Long totalElementsObj = jdbcTemplate.queryForObject(countSql, Long.class, params.toArray());
        long totalElements = totalElementsObj != null ? totalElementsObj : 0L;
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / size);

        String selectSql = "SELECT id, email, display_name, status, system_role, email_verified_at, created_at, updated_at, version " +
                "FROM users" + whereSql + " " + orderSql + " LIMIT ? OFFSET ?";

        List<Object> queryParams = new ArrayList<>(params);
        queryParams.add(size);
        queryParams.add(page * size);

        List<AdminUserResponse> users = jdbcTemplate.query(
                selectSql,
                (rs, rowNum) -> mapToAdminUserResponse(rs),
                queryParams.toArray()
        );

        return new AdminPageResponse<>(users, page, size, totalElements, totalPages, null, null);
    }

    public AdminUserResponse updateUserStatus(
            SessionService.Principal principal,
            UUID targetUserId,
            UserStatusUpdateRequest request) {

        if (principal == null) {
            throw AdminException.unauthorized("Authentication required");
        }
        if (targetUserId == null || request == null || request.status() == null || request.expectedVersion() == null) {
            throw AdminException.validationFailed("Invalid request parameters");
        }
        if (request.expectedVersion() < 0) {
            throw AdminException.validationFailed("Expected version must be non-negative");
        }

        // Validate admin access via central access policy
        accessPolicy.requireSystemAdmin(principal);

        return transactionTemplate.execute(status -> {
            // 1. Transaction advisory lock
            jdbcTemplate.execute("SELECT pg_advisory_xact_lock(1005001)");

            UUID actorId = principal.userId();

            // 2. Deterministic row locking order on users
            if (actorId.equals(targetUserId)) {
                jdbcTemplate.queryForList("SELECT id FROM users WHERE id = ? FOR UPDATE", actorId);
            } else {
                UUID first = actorId.compareTo(targetUserId) < 0 ? actorId : targetUserId;
                UUID second = actorId.compareTo(targetUserId) < 0 ? targetUserId : actorId;
                jdbcTemplate.queryForList("SELECT id FROM users WHERE id IN (?, ?) ORDER BY id FOR UPDATE", first, second);
            }

            // 3. Validate actor is ACTIVE, verified, and ADMIN
            List<Map<String, Object>> actorRows = jdbcTemplate.queryForList(
                    "SELECT id, status, system_role, email_verified_at FROM users WHERE id = ?",
                    actorId
            );
            if (actorRows.isEmpty()) {
                throw AdminException.forbidden("Actor not found");
            }
            Map<String, Object> actorRow = actorRows.get(0);
            String actorStatus = (String) actorRow.get("status");
            String actorRole = (String) actorRow.get("system_role");
            Object actorVerified = actorRow.get("email_verified_at");
            if (!"ACTIVE".equalsIgnoreCase(actorStatus) || !"ADMIN".equalsIgnoreCase(actorRole) || actorVerified == null) {
                throw AdminException.forbidden("Actor must be an active, verified administrator");
            }

            // 4. Validate target exists
            List<TargetUserData> targetRows = jdbcTemplate.query(
                    "SELECT id, email, display_name, status, system_role, email_verified_at, created_at, updated_at, version " +
                            "FROM users WHERE id = ?",
                    (rs, rowNum) -> new TargetUserData(
                            (UUID) rs.getObject("id"),
                            rs.getString("email"),
                            rs.getString("display_name"),
                            User.Status.valueOf(rs.getString("status")),
                            User.SystemRole.valueOf(rs.getString("system_role")),
                            getInstant(rs, "email_verified_at"),
                            getInstant(rs, "created_at"),
                            getInstant(rs, "updated_at"),
                            rs.getLong("version")
                    ),
                    targetUserId
            );
            if (targetRows.isEmpty()) {
                throw AdminException.notFound("Target user not found");
            }
            TargetUserData target = targetRows.get(0);

            // 5. Validate optimistic version
            if (!target.version().equals(request.expectedVersion())) {
                throw AdminException.concurrentChange("Concurrent modification detected: version mismatch");
            }

            // 6. Idempotent no-op
            if (target.status() == request.status()) {
                return new AdminUserResponse(
                        target.id(),
                        target.email(),
                        target.displayName(),
                        target.status(),
                        target.systemRole(),
                        target.emailVerifiedAt(),
                        target.createdAt(),
                        target.updatedAt(),
                        target.version()
                );
            }

            // 7. Validate state transitions:
            // - ACTIVE -> LOCKED (valid)
            // - PENDING -> LOCKED (valid)
            // - LOCKED -> ACTIVE only if email_verified_at != null (valid; if unverified -> 409 STATE_TRANSITION_INVALID)
            // - LOCKED -> PENDING only if email_verified_at == null (valid; if verified -> 409 STATE_TRANSITION_INVALID)
            // - Any other transition -> 409 STATE_TRANSITION_INVALID
            User.Status currentStatus = target.status();
            User.Status newStatus = request.status();

            if (currentStatus == User.Status.ACTIVE && newStatus == User.Status.LOCKED) {
                // Valid
            } else if (currentStatus == User.Status.PENDING && newStatus == User.Status.LOCKED) {
                // Valid
            } else if (currentStatus == User.Status.LOCKED && newStatus == User.Status.ACTIVE) {
                if (target.emailVerifiedAt() == null) {
                    throw AdminException.stateTransitionInvalid("Cannot activate unverified account");
                }
            } else if (currentStatus == User.Status.LOCKED && newStatus == User.Status.PENDING) {
                if (target.emailVerifiedAt() != null) {
                    throw AdminException.stateTransitionInvalid("Cannot transition verified account to PENDING");
                }
            } else {
                throw AdminException.stateTransitionInvalid("Invalid status transition from " + currentStatus + " to " + newStatus);
            }

            // 8. Last active admin protection:
            // If target has system_role = 'ADMIN' and is ACTIVE, count active verified admins
            if (target.systemRole() == User.SystemRole.ADMIN && currentStatus == User.Status.ACTIVE) {
                Integer activeAdmins = jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM users WHERE system_role = 'ADMIN' AND status = 'ACTIVE' AND email_verified_at IS NOT NULL",
                        Integer.class
                );
                if (activeAdmins == null || activeAdmins <= 1) {
                    throw AdminException.lastActiveAdmin("Cannot lock or demote the last active verified administrator");
                }
            }

            // 9. Sets local devsphere.actor_id before update so ds_audit_change attributes the audit log
            jdbcTemplate.queryForObject("SELECT set_config('devsphere.actor_id', ?, true)", String.class, actorId.toString());

            // 10. Performs UPDATE users SET status = ?, version = version + 1 WHERE id = ? AND version = ?
            int rowsUpdated = jdbcTemplate.update(
                    "UPDATE users SET status = ?, version = version + 1, updated_at = clock_timestamp() WHERE id = ? AND version = ?",
                    newStatus.name(),
                    targetUserId,
                    target.version()
            );
            if (rowsUpdated == 0) {
                throw AdminException.concurrentChange("Concurrent modification detected during update");
            }

            if (newStatus == User.Status.LOCKED) {
                jdbcTemplate.update(
                        "UPDATE auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = ? AND revoked_at IS NULL",
                        targetUserId
                );
                scheduleDisconnectUser(targetUserId);
            }

            // 11. Fetch updated target user
            TargetUserData updated = jdbcTemplate.queryForObject(
                    "SELECT id, email, display_name, status, system_role, email_verified_at, created_at, updated_at, version " +
                            "FROM users WHERE id = ?",
                    (rs, rowNum) -> new TargetUserData(
                            (UUID) rs.getObject("id"),
                            rs.getString("email"),
                            rs.getString("display_name"),
                            User.Status.valueOf(rs.getString("status")),
                            User.SystemRole.valueOf(rs.getString("system_role")),
                            getInstant(rs, "email_verified_at"),
                            getInstant(rs, "created_at"),
                            getInstant(rs, "updated_at"),
                            rs.getLong("version")
                    ),
                    targetUserId
            );

            return new AdminUserResponse(
                    updated.id(),
                    updated.email(),
                    updated.displayName(),
                    updated.status(),
                    updated.systemRole(),
                    updated.emailVerifiedAt(),
                    updated.createdAt(),
                    updated.updatedAt(),
                    updated.version()
            );
        });
    }

    public AdminUserDetailResponse getUserDetail(UUID userId) {
        if (userId == null) {
            throw AdminException.validationFailed("userId is required");
        }
        String sql = """
                SELECT u.id, u.email, u.display_name, u.status, u.system_role,
                       u.email_verified_at, u.created_at, u.updated_at, u.version,
                       (SELECT count(*) FROM auth_sessions s
                        WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()) AS active_session_count,
                       (SELECT count(*) FROM workspace_members wm
                        WHERE wm.user_id = u.id AND wm.status = 'ACTIVE') AS active_workspace_count,
                       (SELECT count(*) FROM workspaces w
                        WHERE w.owner_id = u.id) AS owned_workspace_count,
                       (SELECT count(*) FROM project_members pm
                        WHERE pm.user_id = u.id AND pm.status = 'ACTIVE') AS active_project_count
                FROM users u
                WHERE u.id = ?
                """;
        List<AdminUserDetailResponse> rows = jdbcTemplate.query(
                sql,
                (rs, rowNum) -> new AdminUserDetailResponse(
                        (UUID) rs.getObject("id"),
                        rs.getString("email"),
                        rs.getString("display_name"),
                        User.Status.valueOf(rs.getString("status")),
                        User.SystemRole.valueOf(rs.getString("system_role")),
                        getInstant(rs, "email_verified_at"),
                        getInstant(rs, "created_at"),
                        getInstant(rs, "updated_at"),
                        rs.getLong("version"),
                        rs.getLong("active_session_count"),
                        rs.getLong("active_workspace_count"),
                        rs.getLong("owned_workspace_count"),
                        rs.getLong("active_project_count")
                ),
                userId
        );
        if (rows.isEmpty()) {
            throw AdminException.notFound("Target user not found");
        }
        return rows.get(0);
    }

    public List<AdminUserSessionResponse> getUserSessions(UUID userId) {
        if (userId == null) {
            throw AdminException.validationFailed("userId is required");
        }
        Boolean exists = jdbcTemplate.queryForObject("SELECT EXISTS(SELECT 1 FROM users WHERE id = ?)", Boolean.class, userId);
        if (!Boolean.TRUE.equals(exists)) {
            throw AdminException.notFound("Target user not found");
        }
        String sql = """
                SELECT id, session_family_id, issued_at, expires_at, created_at, user_agent, host(ip) AS ip_address
                FROM auth_sessions
                WHERE user_id = ?
                  AND revoked_at IS NULL
                  AND expires_at > clock_timestamp()
                ORDER BY issued_at DESC, id ASC
                LIMIT 100
                """;
        return jdbcTemplate.query(
                sql,
                (rs, rowNum) -> new AdminUserSessionResponse(
                        (UUID) rs.getObject("id"),
                        (UUID) rs.getObject("session_family_id"),
                        getInstant(rs, "issued_at"),
                        getInstant(rs, "expires_at"),
                        getInstant(rs, "created_at"),
                        rs.getString("user_agent"),
                        rs.getString("ip_address")
                ),
                userId
        );
    }

    public AdminSessionRevokeResponse revokeUserSessions(SessionService.Principal principal, UUID targetUserId) {
        if (principal == null) {
            throw AdminException.unauthorized("Authentication required");
        }
        if (targetUserId == null) {
            throw AdminException.validationFailed("userId is required");
        }
        accessPolicy.requireSystemAdmin(principal);

        return transactionTemplate.execute(status -> {
            List<UUID> lockedUser = jdbcTemplate.query(
                    "SELECT id FROM users WHERE id = ? FOR UPDATE",
                    (rs, rowNum) -> (UUID) rs.getObject("id"),
                    targetUserId
            );
            if (lockedUser.isEmpty()) {
                throw AdminException.notFound("Target user not found");
            }

            jdbcTemplate.queryForObject(
                    "SELECT set_config('devsphere.actor_id', ?, true)",
                    String.class,
                    principal.userId().toString()
            );

            List<UUID> revokedIds = jdbcTemplate.query(
                    "UPDATE auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = ? AND revoked_at IS NULL RETURNING id",
                    (rs, rowNum) -> (UUID) rs.getObject("id"),
                    targetUserId
            );
            int revokedCount = revokedIds.size();

            AuditLogService auditLogService = auditLogServiceProvider == null ? null : auditLogServiceProvider.getIfAvailable();
            if (auditLogService != null) {
                auditLogService.record(
                        principal.userId(),
                        "ADMIN_USER_SESSIONS_REVOKED",
                        "user",
                        targetUserId,
                        Map.of("revokedSessions", revokedCount)
                );
            } else {
                jdbcTemplate.update(
                        "INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata) " +
                                "VALUES (?, 'ADMIN_USER_SESSIONS_REVOKED', 'user', ?, ?::jsonb)",
                        principal.userId(),
                        targetUserId,
                        "{\"schemaVersion\":1,\"source\":\"application\",\"revokedSessions\":" + revokedCount + "}"
                );
            }

            scheduleDisconnectUser(targetUserId);

            Timestamp ts = jdbcTemplate.queryForObject("SELECT clock_timestamp()", Timestamp.class);
            Instant revokedAt = ts != null ? ts.toInstant() : Instant.now();
            return new AdminSessionRevokeResponse(targetUserId, revokedCount, revokedAt);
        });
    }

    public AdminOverviewResponse getOverview() {
        Map<String, Long> usersByStatus = new LinkedHashMap<>();
        for (User.Status status : User.Status.values()) {
            usersByStatus.put(status.name(), 0L);
        }
        jdbcTemplate.query("SELECT status, count(*) AS cnt FROM users GROUP BY status", rs -> {
            usersByStatus.put(rs.getString("status"), rs.getLong("cnt"));
        });
        long totalUsers = usersByStatus.values().stream().mapToLong(Long::longValue).sum();

        Map<String, Object> wsCounts = jdbcTemplate.queryForMap(
                "SELECT count(*) AS total, count(*) FILTER (WHERE status = 'ACTIVE') AS active FROM workspaces"
        );
        long totalWorkspaces = ((Number) wsCounts.get("total")).longValue();
        long activeWorkspaces = ((Number) wsCounts.get("active")).longValue();

        Map<String, Long> projectsByStatus = new LinkedHashMap<>();
        jdbcTemplate.query("SELECT status, count(*) AS cnt FROM projects GROUP BY status ORDER BY status", rs -> {
            projectsByStatus.put(rs.getString("status"), rs.getLong("cnt"));
        });
        long totalProjects = projectsByStatus.values().stream().mapToLong(Long::longValue).sum();

        Long activeSessionsObj = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM auth_sessions WHERE revoked_at IS NULL AND expires_at > clock_timestamp()",
                Long.class
        );
        long activeAuthSessions = activeSessionsObj != null ? activeSessionsObj : 0L;

        RealtimeSessionRegistry registry = realtimeSessionRegistryProvider == null
                ? null
                : realtimeSessionRegistryProvider.getIfAvailable();
        int activeWebSocketSessions = registry != null ? registry.activeWebSocketSessionCount() : 0;
        int activeAuthenticatedWebSocketSessions = registry != null ? registry.activeAuthenticatedSessionCount() : 0;
        int activeRealtimeUsers = registry != null ? registry.activeUserCount() : 0;

        Map<String, Long> backgroundJobsByStatus = new LinkedHashMap<>();
        for (BackgroundJob.Status status : BackgroundJob.Status.values()) {
            backgroundJobsByStatus.put(status.name(), 0L);
        }
        jdbcTemplate.query(
                "SELECT status, count(*) AS cnt FROM background_jobs " +
                        "WHERE job_kind NOT IN ('IDEMPOTENCY', 'AUTH_VERIFY_EMAIL', 'AUTH_RESET_PASSWORD') GROUP BY status",
                (org.springframework.jdbc.core.RowCallbackHandler) rs ->
                        backgroundJobsByStatus.put(rs.getString("status"), rs.getLong("cnt"))
        );
        Long deadObj = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM background_jobs WHERE status = 'FAILED' AND attempts >= ? " +
                        "AND job_kind NOT IN ('IDEMPOTENCY', 'AUTH_VERIFY_EMAIL', 'AUTH_RESET_PASSWORD')",
                Long.class,
                JobQueue.MAX_ATTEMPTS
        );
        long deadLetteredJobs = deadObj != null ? deadObj : 0L;

        return new AdminOverviewResponse(
                totalUsers,
                usersByStatus,
                totalWorkspaces,
                activeWorkspaces,
                totalProjects,
                projectsByStatus,
                activeAuthSessions,
                activeWebSocketSessions,
                activeAuthenticatedWebSocketSessions,
                activeRealtimeUsers,
                backgroundJobsByStatus,
                deadLetteredJobs,
                Instant.now()
        );
    }

    private void scheduleDisconnectUser(UUID userId) {
        if (userId == null) {
            return;
        }
        RealtimeSessionRegistry registry = realtimeSessionRegistryProvider == null
                ? null
                : realtimeSessionRegistryProvider.getIfAvailable();
        if (registry == null) {
            return;
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    registry.disconnectUser(userId);
                }
            });
        } else {
            registry.disconnectUser(userId);
        }
    }

    public AdminPageResponse<AdminAuditLogResponse> getAuditLogs(
            int page,
            int size,
            UUID actorId,
            String action,
            String entityType,
            Instant from,
            Instant to,
            String sort) {
        return getAuditLogs(page, size, AuditLogFilter.of(actorId, action, entityType, from, to), sort);
    }

    public AdminPageResponse<AdminAuditLogResponse> getAuditLogs(
            int page,
            int size,
            AuditLogFilter filter,
            String sort) {

        if (page < 0 || page > 10000) {
            throw AdminException.validationFailed("Page index out of bounds (0..10000)");
        }
        if (size < 1 || size > 100) {
            throw AdminException.validationFailed("Page size out of bounds (1..100)");
        }

        AuditWhere where = buildAuditWhere(filter);
        String whereSql = where.sql();
        List<Object> params = where.params();
        Instant effectiveFrom = where.effectiveFrom();
        Instant effectiveTo = where.effectiveTo();
        String orderSql = parseAndValidateSort(sort, AUDIT_SORT_FIELDS, "occurred_at DESC") + ", id ASC";

        String countSql = "SELECT count(*) FROM audit_logs" + whereSql;
        Long totalElementsObj = jdbcTemplate.queryForObject(countSql, Long.class, params.toArray());
        long totalElements = totalElementsObj != null ? totalElementsObj : 0L;
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / size);

        String selectSql = "SELECT id, workspace_id, project_id, actor_id, action, entity_type, entity_id, " +
                "before_json, after_json, occurred_at, trace_id FROM audit_logs" +
                whereSql + " " + orderSql + " LIMIT ? OFFSET ?";

        List<Object> queryParams = new ArrayList<>(params);
        queryParams.add(size);
        queryParams.add(page * size);

        List<AdminAuditLogResponse> logs = jdbcTemplate.query(
                selectSql,
                (rs, rowNum) -> mapToAdminAuditLogResponse(rs),
                queryParams.toArray()
        );

        return new AdminPageResponse<>(logs, page, size, totalElements, totalPages, effectiveFrom, effectiveTo);
    }

    /** Counts audit events by action and UTC day within the same database snapshot. */
    public AuditSummaryResponse summarizeAuditLogs(Instant from, Instant to) {
        AuditWhere where = buildAuditWhere(AuditLogFilter.range(from, to));
        String sql = """
                WITH counts AS (
                    SELECT day, action, count(*) AS events
                    FROM (
                        SELECT (occurred_at AT TIME ZONE 'UTC')::date AS day, action
                        FROM audit_logs %s
                    ) matching
                    GROUP BY GROUPING SETS ((day), (action))
                ), top_actions AS (
                    SELECT day, action, events FROM counts WHERE day IS NULL
                    ORDER BY events DESC, action ASC LIMIT %d
                )
                SELECT day, action, events FROM counts WHERE day IS NOT NULL
                UNION ALL
                SELECT day, action, events FROM top_actions
                ORDER BY day ASC NULLS LAST, events DESC, action ASC
                """.formatted(where.sql(), MAX_SUMMARY_GROUPS);
        List<AuditSummaryResponse.ActionCount> actions = new ArrayList<>();
        Map<LocalDate, Long> countsByDay = new HashMap<>();
        jdbcTemplate.query(sql, rs -> {
            LocalDate day = rs.getObject("day", LocalDate.class);
            long count = rs.getLong("events");
            if (day == null) {
                actions.add(new AuditSummaryResponse.ActionCount(rs.getString("action"), count));
            } else {
                countsByDay.put(day, count);
            }
        }, where.params().toArray());

        LocalDate first = where.effectiveFrom().atOffset(ZoneOffset.UTC).toLocalDate();
        LocalDate last = where.effectiveTo().atOffset(ZoneOffset.UTC).toLocalDate();
        List<AuditSummaryResponse.DayCount> daily = first.datesUntil(last.plusDays(1))
                .map(day -> new AuditSummaryResponse.DayCount(day, countsByDay.getOrDefault(day, 0L)))
                .toList();
        long total = daily.stream().mapToLong(AuditSummaryResponse.DayCount::count).sum();
        return new AuditSummaryResponse(where.effectiveFrom(), where.effectiveTo(), total, actions, daily);
    }

    /**
     * Returns at most {@link #MAX_EXPORT_ROWS} audit events matching the filter, newest first,
     * using the same redacted projection as the paginated search.
     */
    public List<AdminAuditLogResponse> exportAuditLogs(AuditLogFilter filter) {
        AuditWhere where = buildAuditWhere(filter);
        List<Object> params = new ArrayList<>(where.params());
        params.add(MAX_EXPORT_ROWS);
        return jdbcTemplate.query(
                "SELECT id, workspace_id, project_id, actor_id, action, entity_type, entity_id, " +
                        "before_json, after_json, occurred_at, trace_id FROM audit_logs" +
                        where.sql() + " ORDER BY occurred_at DESC, id ASC LIMIT ?",
                (rs, rowNum) -> mapToAdminAuditLogResponse(rs),
                params.toArray()
        );
    }

    /**
     * Optional audit search criteria. {@code from}/{@code to} must be supplied together (max 31 days);
     * when both are omitted the last 30 days are searched.
     */
    public record AuditLogFilter(
            UUID actorId,
            String action,
            String entityType,
            UUID workspaceId,
            UUID projectId,
            UUID entityId,
            String traceId,
            Instant from,
            Instant to) {

        public static AuditLogFilter of(UUID actorId, String action, String entityType, Instant from, Instant to) {
            return new AuditLogFilter(actorId, action, entityType, null, null, null, null, from, to);
        }

        public static AuditLogFilter range(Instant from, Instant to) {
            return new AuditLogFilter(null, null, null, null, null, null, null, from, to);
        }
    }

    private record AuditWhere(String sql, List<Object> params, Instant effectiveFrom, Instant effectiveTo) {}

    private AuditWhere buildAuditWhere(AuditLogFilter filter) {
        AuditLogFilter criteria = filter != null ? filter : AuditLogFilter.range(null, null);
        Instant effectiveTo = criteria.to();
        Instant effectiveFrom = criteria.from();

        if (effectiveFrom == null && effectiveTo == null) {
            effectiveTo = databaseNow();
            effectiveFrom = effectiveTo.minus(Duration.ofDays(30));
        } else if (effectiveFrom == null || effectiveTo == null) {
            throw AdminException.validationFailed("Both 'from' and 'to' must be provided together or omitted");
        } else {
            if (!effectiveFrom.isBefore(effectiveTo)) {
                throw AdminException.validationFailed("'from' timestamp must be strictly before 'to' timestamp");
            }
            long days = Duration.between(effectiveFrom, effectiveTo).toDays();
            if (days > 31) {
                throw AdminException.validationFailed("Date span cannot exceed 31 days");
            }
        }

        List<String> whereClauses = new ArrayList<>();
        List<Object> params = new ArrayList<>();

        whereClauses.add("occurred_at >= ? AND occurred_at <= ?");
        params.add(effectiveFrom.atOffset(ZoneOffset.UTC));
        params.add(effectiveTo.atOffset(ZoneOffset.UTC));

        if (criteria.actorId() != null) {
            whereClauses.add("actor_id = ?");
            params.add(criteria.actorId());
        }

        if (criteria.action() != null && !criteria.action().isBlank()) {
            whereClauses.add("action = ?");
            params.add(criteria.action().strip());
        }

        if (criteria.entityType() != null && !criteria.entityType().isBlank()) {
            whereClauses.add("entity_type = ?");
            params.add(criteria.entityType().strip());
        }

        if (criteria.workspaceId() != null) {
            whereClauses.add("workspace_id = ?");
            params.add(criteria.workspaceId());
        }

        if (criteria.projectId() != null) {
            whereClauses.add("project_id = ?");
            params.add(criteria.projectId());
        }

        if (criteria.entityId() != null) {
            whereClauses.add("entity_id = ?");
            params.add(criteria.entityId());
        }

        if (criteria.traceId() != null && !criteria.traceId().isBlank()) {
            String traceId = criteria.traceId().strip();
            if (!TRACE_ID_PATTERN.matcher(traceId).matches()) {
                throw AdminException.validationFailed("traceId must match ^[a-zA-Z0-9._-]{1,64}$");
            }
            whereClauses.add("trace_id = ?");
            params.add(traceId);
        }

        return new AuditWhere(" WHERE " + String.join(" AND ", whereClauses), params, effectiveFrom, effectiveTo);
    }

    private String parseAndValidateSort(String sort, Map<String, String> allowedFields, String defaultOrder) {
        if (sort == null || sort.isBlank()) {
            return "ORDER BY " + defaultOrder;
        }

        String[] parts = sort.split(",");
        String field = parts[0].trim();
        String direction = parts.length > 1 ? parts[1].trim().toLowerCase(Locale.ROOT) : "asc";

        if (!allowedFields.containsKey(field)) {
            throw AdminException.validationFailed("Invalid sort field: " + field);
        }
        if (!"asc".equals(direction) && !"desc".equals(direction)) {
            throw AdminException.validationFailed("Invalid sort direction: " + direction);
        }

        String column = allowedFields.get(field);
        if ("email".equals(field) || "displayName".equals(field)) {
            return "ORDER BY " + column + " COLLATE \"C\" " + direction.toUpperCase(Locale.ROOT);
        }
        return "ORDER BY " + column + " " + direction.toUpperCase(Locale.ROOT);
    }

    private String escapeSqlLike(String value) {
        return value
                .replace("!", "!!")
                .replace("%", "!%")
                .replace("_", "!_");
    }

    private AdminUserResponse mapToAdminUserResponse(ResultSet rs) throws SQLException {
        return new AdminUserResponse(
                (UUID) rs.getObject("id"),
                rs.getString("email"),
                rs.getString("display_name"),
                User.Status.valueOf(rs.getString("status")),
                User.SystemRole.valueOf(rs.getString("system_role")),
                getInstant(rs, "email_verified_at"),
                getInstant(rs, "created_at"),
                getInstant(rs, "updated_at"),
                rs.getLong("version")
        );
    }

    private AdminAuditLogResponse mapToAdminAuditLogResponse(ResultSet rs) throws SQLException {
        UUID id = (UUID) rs.getObject("id");
        UUID workspaceId = (UUID) rs.getObject("workspace_id");
        UUID projectId = (UUID) rs.getObject("project_id");
        UUID actorId = (UUID) rs.getObject("actor_id");
        String action = rs.getString("action");
        String entityType = rs.getString("entity_type");
        UUID entityId = (UUID) rs.getObject("entity_id");
        String beforeJson = rs.getString("before_json");
        String afterJson = rs.getString("after_json");
        Instant occurredAt = getInstant(rs, "occurred_at");
        String traceId = rs.getString("trace_id");

        Map<String, Object> safeDetails = buildSafeDetails(beforeJson, afterJson);

        return new AdminAuditLogResponse(
                id,
                workspaceId,
                projectId,
                actorId,
                action,
                entityType,
                entityId,
                safeDetails,
                occurredAt,
                traceId
        );
    }

    private Map<String, Object> buildSafeDetails(String beforeJson, String afterJson) {
        Map<String, Object> safeDetails = new LinkedHashMap<>();
        Map<String, Object> beforeMap = extractWhitelistedFields(beforeJson);
        Map<String, Object> afterMap = extractWhitelistedFields(afterJson);

        if (!beforeMap.isEmpty()) {
            safeDetails.put("before", beforeMap);
        }
        if (!afterMap.isEmpty()) {
            safeDetails.put("after", afterMap);
        }

        return safeDetails;
    }

    private Map<String, Object> extractWhitelistedFields(String jsonStr) {
        if (jsonStr == null || jsonStr.isBlank()) {
            return Collections.emptyMap();
        }

        try {
            JsonNode root = objectMapper.readTree(jsonStr);
            if (root == null || !root.isObject()) {
                return Collections.emptyMap();
            }

            Map<String, Object> result = new LinkedHashMap<>();
            var fields = root.properties();
            for (var entry : fields) {
                String fieldName = entry.getKey();
                if (WHITELISTED_SAFE_FIELDS.contains(fieldName)) {
                    JsonNode val = entry.getValue();
                    if (val.isTextual()) {
                        result.put(fieldName, val.asText());
                    } else if (val.isNumber()) {
                        result.put(fieldName, val.numberValue());
                    } else if (val.isBoolean()) {
                        result.put(fieldName, val.asBoolean());
                    } else if (val.isNull()) {
                        result.put(fieldName, null);
                    }
                }
            }
            return result;
        } catch (Exception ex) {
            return Collections.emptyMap();
        }
    }

    private Instant getInstant(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts != null ? ts.toInstant() : null;
    }

    private Instant databaseNow() {
        Timestamp ts = jdbcTemplate.queryForObject("SELECT now()", Timestamp.class);
        return ts != null ? ts.toInstant() : Instant.now();
    }

    private record TargetUserData(
            UUID id,
            String email,
            String displayName,
            User.Status status,
            User.SystemRole systemRole,
            Instant emailVerifiedAt,
            Instant createdAt,
            Instant updatedAt,
            Long version
    ) {}
}
