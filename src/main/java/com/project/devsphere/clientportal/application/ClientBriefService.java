package com.project.devsphere.clientportal.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.clientportal.api.dto.ClientBriefResponse;
import com.project.devsphere.clientportal.api.dto.PublishClientBriefRequest;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.operations.infrastructure.cache.PostCommitCacheEvictor;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ClientBriefService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String KIND = "CLIENT_BRIEF";

    private final JdbcTemplate jdbc;
    private final AccessPolicy access;
    private final PostCommitCacheEvictor caches;

    public ClientBriefService(JdbcTemplate jdbc, AccessPolicy access, PostCommitCacheEvictor caches) {
        this.jdbc = jdbc;
        this.access = access;
        this.caches = caches;
    }

    @Transactional(readOnly = true)
    public ClientBriefResponse get(SessionService.Principal principal, UUID workspaceId, UUID projectId) {
        access.requireProjectAccess(principal, workspaceId, projectId);
        return latest(projectId);
    }

    @Transactional
    public ClientBriefResponse publish(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                       PublishClientBriefRequest request) {
        access.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        // Use the same project lock as report writes to make a revision check and publication atomic.
        jdbc.queryForObject("SELECT id FROM projects WHERE id = ? AND workspace_id = ? FOR UPDATE",
                UUID.class, projectId, workspaceId);
        access.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        if (!Objects.equals(latest(projectId).revision(), request.expectedRevision())) {
            throw new ClientPortalException(HttpStatus.CONFLICT, "CLIENT_BRIEF_STALE", "A newer client brief was published. Refresh before publishing again.");
        }

        var published = new ClientBriefResponse.Publication(request.summary().strip(),
                request.requirements().stream().map(item -> new ClientBriefResponse.Requirement(
                        item.title().strip(), item.acceptance().strip())).toList(),
                request.forecastFinish() == null ? null : request.forecastFinish().toString(),
                request.riskLevel(), request.riskSummary() == null ? null : request.riskSummary().strip());

        jdbc.queryForObject("SELECT set_config('devsphere.actor_id', ?, true)", String.class, principal.userId().toString());
        ClientBriefResponse response = jdbc.queryForObject("""
                INSERT INTO reports (project_id, type, period_start, period_end, status, content,
                    client_publication, visible_to_client, generated_by, approved_by, published_at)
                VALUES (?, 'CLIENT_ROADMAP', current_date, current_date, 'PUBLISHED',
                    '{"schemaVersion":1,"title":"Client delivery brief"}'::jsonb,
                    jsonb_build_object('kind', ?, 'summary', ?, 'brief', CAST(? AS jsonb)),
                    true, ?, ?, clock_timestamp())
                RETURNING id, published_at
                """, (row, index) -> new ClientBriefResponse(row.getObject("id", UUID.class),
                        row.getTimestamp("published_at").toInstant(), published),
                projectId, KIND, published.summary(), write(published), principal.userId(), principal.userId());
        caches.evictProjectCaches(projectId);
        return response;
    }

    private ClientBriefResponse latest(UUID projectId) {
        return jdbc.query("""
                SELECT id, published_at, client_publication -> 'brief' AS brief
                FROM reports
                WHERE project_id = ? AND type = 'CLIENT_ROADMAP' AND status = 'PUBLISHED' AND visible_to_client
                  AND client_publication ->> 'kind' = ?
                ORDER BY published_at DESC, id DESC LIMIT 1
                """, rows -> rows.next() ? new ClientBriefResponse(rows.getObject("id", UUID.class),
                        rows.getTimestamp("published_at").toInstant(), read(rows.getString("brief")))
                        : new ClientBriefResponse(null, null, null), projectId, KIND);
    }

    private String write(ClientBriefResponse.Publication brief) {
        try {
            return JSON.writeValueAsString(brief);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Could not encode client brief", error);
        }
    }

    private ClientBriefResponse.Publication read(String json) {
        try {
            return JSON.readValue(json, ClientBriefResponse.Publication.class);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Could not decode client brief", error);
        }
    }
}
