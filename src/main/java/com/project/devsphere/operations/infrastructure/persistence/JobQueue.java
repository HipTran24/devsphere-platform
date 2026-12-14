package com.project.devsphere.operations.infrastructure.persistence;

import com.project.devsphere.operations.domain.BackgroundJob;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

/** Internal worker adapter with expiring leases. Delivery is at least once;
 * consumers deduplicate using the persisted event/idempotency key.
 */
@Component
public class JobQueue {

    /** Attempts after which a job is no longer claimable (dead-lettered) until an operator retries it. */
    public static final int MAX_ATTEMPTS = 5;
    public static final int MAX_ERROR_LENGTH = 2000;
    public static final int MAX_BACKOFF_SECONDS = 86_400;

    /** Kinds owned by dedicated workers or used as idempotency records; never handed to generic workers. */
    public static final Set<BackgroundJob.JobKind> NON_DISPATCHABLE_KINDS = EnumSet.of(
            BackgroundJob.JobKind.IDEMPOTENCY,
            BackgroundJob.JobKind.AUTH_VERIFY_EMAIL,
            BackgroundJob.JobKind.AUTH_RESET_PASSWORD);

    private final JdbcTemplate jdbc;
    public JobQueue(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional
    public Optional<UUID> claim(String worker, int leaseSeconds) {
        validateLease(worker, leaseSeconds);
        return jdbc.query("""
                with candidate as (
                  select id from background_jobs
                  where job_kind not in ('IDEMPOTENCY', 'AUTH_VERIFY_EMAIL', 'AUTH_RESET_PASSWORD') and attempts<5 and scheduled_at<=now()
                    and (status in ('QUEUED','FAILED') or (status='RUNNING' and locked_until<=now()))
                  order by scheduled_at,id for update skip locked limit 1
                )
                update background_jobs j set status='RUNNING',attempts=attempts+1,
                  locked_by=?,locked_until=now()+(? * interval '1 second'),started_at=now()
                from candidate c where j.id=c.id returning j.id
                """, (rs,n)->rs.getObject(1,UUID.class), worker, leaseSeconds).stream().findFirst();
    }

    /** Claims the oldest due job of one dispatchable kind, honouring the same lease rules as {@link #claim}. */
    @Transactional
    public Optional<UUID> claimByKind(BackgroundJob.JobKind kind, String worker, int leaseSeconds) {
        requireDispatchable(kind);
        validateLease(worker, leaseSeconds);
        return jdbc.query("""
                with candidate as (
                  select id from background_jobs
                  where job_kind=? and attempts<? and scheduled_at<=now()
                    and (status in ('QUEUED','FAILED') or (status='RUNNING' and locked_until<=now()))
                  order by scheduled_at,id for update skip locked limit 1
                )
                update background_jobs j set status='RUNNING',attempts=attempts+1,
                  locked_by=?,locked_until=now()+(? * interval '1 second'),started_at=now()
                from candidate c where j.id=c.id returning j.id
                """, (rs,n)->rs.getObject(1,UUID.class), kind.name(), MAX_ATTEMPTS, worker, leaseSeconds).stream().findFirst();
    }

    /** Loads the job currently leased by {@code worker}; empty when the lease was lost. */
    @Transactional(readOnly = true)
    public Optional<LeasedJob> findLeased(UUID id, String worker) {
        return jdbc.query("""
                select id,job_kind,workspace_id,project_id,requested_by,idempotency_key,payload::text as payload,attempts
                from background_jobs where id=? and locked_by=? and status='RUNNING'
                  and (job_kind not in ('NOTIFICATION_EMAIL','PROJECT_INVITATION_EMAIL') or locked_until>clock_timestamp())
                """, (rs, n) -> new LeasedJob(
                        rs.getObject("id", UUID.class),
                        BackgroundJob.JobKind.valueOf(rs.getString("job_kind")),
                        rs.getObject("workspace_id", UUID.class),
                        rs.getObject("project_id", UUID.class),
                        rs.getObject("requested_by", UUID.class),
                        rs.getString("idempotency_key"),
                        rs.getString("payload"),
                        rs.getInt("attempts")), id, worker).stream().findFirst();
    }

    @Transactional
    public void complete(UUID id, String worker) {
        int rows = jdbc.update("""
                update background_jobs set status='SUCCESS',finished_at=now(),locked_by=null,locked_until=null
                where id=? and locked_by=? and status='RUNNING' and locked_until>now()
                """, id, worker);
        if (rows!=1) throw new IllegalStateException("Worker does not hold an active lease");
    }

    /** Completes a leased job and stores its JSON object result. */
    @Transactional
    public void complete(UUID id, String worker, String resultJson) {
        if (resultJson == null) {
            complete(id, worker);
            return;
        }
        int rows = jdbc.update("""
                update background_jobs set status='SUCCESS',finished_at=now(),locked_by=null,locked_until=null,
                  last_error=null,result=?::jsonb
                where id=? and locked_by=? and status='RUNNING' and locked_until>now()
                  and (job_kind<>'PROJECT_INVITATION_EMAIL' or locked_until>clock_timestamp())
                """, resultJson, id, worker);
        if (rows!=1) throw new IllegalStateException("Worker does not hold an active lease");
    }

    /** Records the notification send and completes its job while this attempt still holds the lease. */
    @Transactional
    public void completeNotificationEmail(UUID id, String worker, String resultJson) {
        List<NotificationTransition> transitions = jdbc.query("""
                update background_jobs set status='SUCCESS',finished_at=now(),locked_by=null,locked_until=null,
                  last_error=null,result=?::jsonb
                where id=? and job_kind='NOTIFICATION_EMAIL' and locked_by=? and status='RUNNING'
                  and locked_until>clock_timestamp()
                returning job_kind, case when jsonb_typeof(payload->'notificationId')='string'
                  then payload->>'notificationId' end as notification_id
                """, this::notificationTransition, resultJson, id, worker);
        updateLeasedNotification(transitions, "SENT");
    }

    /** Releases final invitation-mail attempts whose worker no longer holds a lease. */
    @Transactional
    public int reconcileExpiredInvitationJobs(int limit) {
        return jdbc.update("""
                with expired as (
                  select id from background_jobs
                  where job_kind='PROJECT_INVITATION_EMAIL' and status='RUNNING'
                    and attempts>=? and locked_until<=statement_timestamp()
                  order by locked_until,id limit ? for update skip locked
                )
                update background_jobs j set status='FAILED',last_error='INVITATION_EMAIL_LEASE_EXPIRED',
                  locked_by=null,locked_until=null,finished_at=now()
                from expired e where j.id=e.id
                """, MAX_ATTEMPTS, limit);
    }

    /** Dead-letters a bounded batch of notification attempts that expired with no retries left. */
    @Transactional
    public int reconcileExpiredNotificationJobs(int limit) {
        List<NotificationTransition> transitions = jdbc.query("""
                with expired as (
                  select id from background_jobs
                  where job_kind='NOTIFICATION_EMAIL' and status='RUNNING'
                    and attempts>=? and locked_until<=statement_timestamp()
                  order by locked_until,id limit ? for update skip locked
                )
                update background_jobs j set status='FAILED',last_error='NOTIFICATION_EMAIL_LEASE_EXPIRED',
                  locked_by=null,locked_until=null,finished_at=now()
                from expired e where j.id=e.id
                returning j.job_kind, case when jsonb_typeof(j.payload->'notificationId')='string'
                  then j.payload->>'notificationId' end as notification_id
                """, this::notificationTransition, MAX_ATTEMPTS, limit);
        for (NotificationTransition transition : transitions) {
            updateNotificationEmailStatus(transition, "PENDING", "FAILED");
        }
        return transitions.size();
    }

    /**
     * Releases a leased job as FAILED and reschedules it after {@code backoffSeconds}. The job stays
     * claimable until it reaches {@link #MAX_ATTEMPTS}; the error text is truncated to
     * {@link #MAX_ERROR_LENGTH} characters.
     */
    @Transactional
    public void fail(UUID id, String worker, String error, int backoffSeconds) {
        if (backoffSeconds < 0 || backoffSeconds > MAX_BACKOFF_SECONDS) {
            throw new IllegalArgumentException("Backoff must be 0.." + MAX_BACKOFF_SECONDS + " seconds");
        }
        List<NotificationTransition> transitions = jdbc.query("""
                update background_jobs set status='FAILED',last_error=?,locked_by=null,locked_until=null,
                  finished_at=case when attempts>=? then now() else null end,
                  scheduled_at=now()+(? * interval '1 second')
                where id=? and locked_by=? and status='RUNNING'
                  and (job_kind not in ('NOTIFICATION_EMAIL','PROJECT_INVITATION_EMAIL') or locked_until>clock_timestamp())
                returning job_kind, case when finished_at is not null and jsonb_typeof(payload->'notificationId')='string'
                  then payload->>'notificationId' end as notification_id
                """, this::notificationTransition, truncateError(error), MAX_ATTEMPTS, backoffSeconds, id, worker);
        updateLeasedNotification(transitions, "FAILED");
    }

    /** Dead-letters a leased job immediately (non-retryable failure); operators may still retry it. */
    @Transactional
    public void failPermanently(UUID id, String worker, String error) {
        List<NotificationTransition> transitions = jdbc.query("""
                update background_jobs set status='FAILED',last_error=?,locked_by=null,locked_until=null,
                  attempts=greatest(attempts,?),finished_at=now()
                where id=? and locked_by=? and status='RUNNING'
                  and (job_kind not in ('NOTIFICATION_EMAIL','PROJECT_INVITATION_EMAIL') or locked_until>clock_timestamp())
                returning job_kind, case when jsonb_typeof(payload->'notificationId')='string'
                  then payload->>'notificationId' end as notification_id
                """, this::notificationTransition, truncateError(error), MAX_ATTEMPTS, id, worker);
        updateLeasedNotification(transitions, "FAILED");
    }

    private void updateLeasedNotification(List<NotificationTransition> transitions, String status) {
        if (transitions.isEmpty()) throw new IllegalStateException("Worker does not hold an active lease");
        updateNotificationEmailStatus(transitions.getFirst(), "PENDING", status);
    }

    /** Extends an active lease; returns false when the worker no longer owns it. */
    @Transactional
    public boolean heartbeat(UUID id, String worker, int leaseSeconds) {
        validateLease(worker, leaseSeconds);
        return jdbc.update("""
                update background_jobs set locked_until=now()+(? * interval '1 second')
                where id=? and locked_by=? and status='RUNNING' and locked_until>now()
                """, leaseSeconds, id, worker) == 1;
    }

    /** Atomically re-queues a FAILED dispatchable job with a fresh attempt budget. */
    @Transactional
    public boolean retryFailed(UUID id) {
        return requeueFailed(id);
    }

    /** Atomically re-queues a FAILED or dead-lettered dispatchable job scheduled immediately at clock_timestamp(). */
    @Transactional
    public boolean requeueFailed(UUID id) {
        List<NotificationTransition> transitions = jdbc.query("""
                update background_jobs set status='QUEUED',attempts=0,scheduled_at=clock_timestamp(),last_error=null,
                  started_at=null,finished_at=null,locked_by=null,locked_until=null,updated_at=clock_timestamp()
                where id=? and status='FAILED'
                  and job_kind not in ('IDEMPOTENCY', 'AUTH_VERIFY_EMAIL', 'AUTH_RESET_PASSWORD','PROJECT_INVITATION_EMAIL')
                returning job_kind, case when jsonb_typeof(payload->'notificationId')='string'
                  then payload->>'notificationId' end as notification_id
                """, this::notificationTransition, id);
        if (transitions.isEmpty()) return false;
        updateNotificationEmailStatus(transitions.getFirst(), "FAILED", "PENDING");
        return true;
    }

    private NotificationTransition notificationTransition(ResultSet rs, int rowNumber) throws SQLException {
        return new NotificationTransition(rs.getString("job_kind"), rs.getString("notification_id"));
    }

    private void updateNotificationEmailStatus(NotificationTransition transition, String from, String to) {
        if (!BackgroundJob.JobKind.NOTIFICATION_EMAIL.name().equals(transition.kind()) || transition.id() == null) return;
        UUID id;
        try {
            id = UUID.fromString(transition.id());
        } catch (IllegalArgumentException malformedId) {
            return;
        }
        if (!id.toString().equalsIgnoreCase(transition.id())) return;
        jdbc.update("update notifications set email_status=?, updated_at=now() where id=? and email_status=?", to, id, from);
    }

    private record NotificationTransition(String kind, String id) {}

    /** Aggregated queue counters for operations dashboards. */
    @Transactional(readOnly = true)
    public Stats stats() {
        Map<String, Map<String, Long>> byKind = new TreeMap<>();
        Map<String, Long> byStatus = new LinkedHashMap<>();
        for (BackgroundJob.Status status : BackgroundJob.Status.values()) {
            byStatus.put(status.name(), 0L);
        }
        jdbc.query("select job_kind,status,count(*) as jobs from background_jobs group by job_kind,status", rs -> {
            String kind = rs.getString("job_kind");
            String status = rs.getString("status");
            long jobs = rs.getLong("jobs");
            byKind.computeIfAbsent(kind, k -> new TreeMap<>()).put(status, jobs);
            byStatus.merge(status, jobs, Long::sum);
        });
        Map<String, Object> extra = jdbc.queryForMap("""
                select count(*) filter (where status='RUNNING' and locked_until<=now()) as expired,
                       count(*) filter (where status='FAILED' and attempts>=? and job_kind not in ('IDEMPOTENCY','AUTH_VERIFY_EMAIL','AUTH_RESET_PASSWORD')) as dead,
                       min(scheduled_at) filter (where status='QUEUED') as oldest
                from background_jobs
                """, MAX_ATTEMPTS);
        Timestamp oldest = (Timestamp) extra.get("oldest");
        return new Stats(byKind, byStatus,
                ((Number) extra.get("expired")).longValue(),
                ((Number) extra.get("dead")).longValue(),
                oldest == null ? null : oldest.toInstant());
    }

    public static String truncateError(String error) {
        String value = error == null || error.isBlank() ? "UNKNOWN_ERROR" : error;
        return value.length() > MAX_ERROR_LENGTH ? value.substring(0, MAX_ERROR_LENGTH) : value;
    }

    private static void requireDispatchable(BackgroundJob.JobKind kind) {
        if (kind == null || NON_DISPATCHABLE_KINDS.contains(kind)) {
            throw new IllegalArgumentException("Job kind is not dispatchable: " + kind);
        }
    }

    private static void validateLease(String worker, int leaseSeconds) {
        if (worker == null || worker.isBlank() || worker.length()>120 || leaseSeconds<1 || leaseSeconds>3600) {
            throw new IllegalArgumentException("Worker and lease of 1..3600 seconds are required");
        }
    }

    /** Snapshot of a job owned by the current worker. */
    public record LeasedJob(
            UUID id,
            BackgroundJob.JobKind kind,
            UUID workspaceId,
            UUID projectId,
            UUID requestedBy,
            String idempotencyKey,
            String payloadJson,
            int attempts) {
    }

    /** Queue counters grouped by kind and status plus lease health indicators. */
    public record Stats(
            Map<String, Map<String, Long>> countsByKindAndStatus,
            Map<String, Long> totalsByStatus,
            long expiredLeases,
            long deadLettered,
            Instant oldestQueuedAt) {

        public long total(BackgroundJob.Status status) {
            return totalsByStatus.getOrDefault(status.name(), 0L);
        }
    }
}
