package com.project.devsphere.ai.application;

import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Semaphore;

@Service
public class RepositoryAiSource {
    private static final Set<ProjectRole> SOURCE_ROLES = Set.of(ProjectRole.PM, ProjectRole.DEVELOPER);
    private static final int MAX_CACHED_REVISIONS = 2;

    record Selection(UUID id, long installationId, long repositoryId, String fullName, boolean verified) {}
    record SourceContext(UUID connectionId, SourceRevision revision, int indexedFiles, int omittedFiles,
                         List<RepositorySourceIndex.Excerpt> excerpts, RepositoryGraph graph) {
        Map<String, Object> promptData() {
            return Map.of("repository", revision.fullName(), "branch", revision.branch(), "commit", revision.sha(),
                    "indexedFiles", indexedFiles, "omittedFiles", omittedFiles, "excerpts", excerpts, "inventory", graph.overview());
        }
    }

    private record CacheKey(UUID projectId, Selection selection, String sha) {}

    private final AccessPolicy access;
    private final JdbcTemplate jdbc;
    private final GitHubRestClient github;
    private final LinkedHashMap<CacheKey, RepositorySourceIndex> cache = new LinkedHashMap<>(4, .75f, true);
    private final Semaphore indexing = new Semaphore(2);

    public RepositoryAiSource(AccessPolicy access, JdbcTemplate jdbc, GitHubRestClient github) {
        this.access = access;
        this.jdbc = jdbc;
        this.github = github;
    }

    SourceContext load(SessionService.Principal principal, UUID workspaceId, UUID projectId, String question) {
        return load(principal, workspaceId, projectId, question, null, null, null);
    }

    SourceContext load(SessionService.Principal principal, UUID workspaceId, UUID projectId, String question,
                       UUID connectionId, String commit) {
        return load(principal, workspaceId, projectId, question, connectionId, commit, null);
    }

    SourceContext load(SessionService.Principal principal, UUID workspaceId, UUID projectId, String question,
                       UUID connectionId, String commit, String branch) {
        access.requireAnyProjectRole(principal, workspaceId, projectId, SOURCE_ROLES);
        Selection repo = select(workspaceId, projectId);
        if (connectionId != null && !connectionId.equals(repo.id())) {
            throw AiException.conflict("SOURCE_CONNECTION_CHANGED", "The repository connection changed. Try again.");
        }
        try {
            SourceRevision current = github.sourceRevision(repo.installationId(), repo.repositoryId(), repo.fullName(), repo.verified());
            SourceRevision revision = commit == null || commit.equals(current.sha()) ? current
                    : new SourceRevision(current.fullName(), "pinned commit", commit);
            if (branch != null && !branch.equals(current.branch())) {
                revision = github.sourceBranches(repo.installationId(), current, repo.verified()).stream()
                        .filter(head -> head.branch().equals(branch)).findFirst()
                        .orElseThrow(() -> AiException.conflict("SOURCE_BRANCH_MISSING", "Branch no longer exists."));
            }
            RepositorySourceIndex source = index(projectId, repo, revision);
            access.requireAnyProjectRole(principal, workspaceId, projectId, SOURCE_ROLES);
            if (!repo.equals(select(workspaceId, projectId))) {
                throw AiException.conflict("SOURCE_CONNECTION_CHANGED", "The repository connection changed. Try again.");
            }
            return new SourceContext(repo.id(), revision, source.indexedFiles(), source.omittedFiles(), source.find(question), source.graph());
        } catch (GitHubApiUnavailableException ex) {
            throw AiException.unprocessable("SOURCE_UNAVAILABLE", "Could not read the connected GitHub repository.");
        }
    }

    void requireCurrentAccess(SessionService.Principal principal, UUID workspaceId, UUID projectId, UUID connectionId) {
        access.requireAnyProjectRole(principal, workspaceId, projectId, SOURCE_ROLES);
        if (!select(workspaceId, projectId).id().equals(connectionId)) {
            throw AiException.conflict("SOURCE_CONNECTION_CHANGED", "The repository connection changed. Try again.");
        }
    }

    List<SourceRevision> branches(Selection repo) {
        var current = github.sourceRevision(repo.installationId(), repo.repositoryId(), repo.fullName(), repo.verified());
        return github.sourceBranches(repo.installationId(), current, repo.verified());
    }

    Selection select(UUID workspaceId, UUID projectId) {
        return jdbc.query("""
                SELECT r.id, r.github_installation_id, r.github_repo_id, r.full_name, r.private,
                       EXISTS (
                         SELECT 1 FROM github_events e
                         WHERE e.repository_id = r.id AND e.project_id = r.project_id AND e.process_status = 'DONE'
                           AND e.payload #>> '{repository,id}' = r.github_repo_id::text
                           AND e.payload #>> '{installation,id}' = r.github_installation_id::text
                       ) AS verified
                FROM github_repositories r WHERE r.workspace_id = ? AND r.project_id = ? AND r.active
                """, (rs, row) -> {
            if (rs.getBoolean("private") && !rs.getBoolean("verified")) {
                throw AiException.unprocessable("SOURCE_UNVERIFIED", "Verify the GitHub App connection before reading private source.");
            }
            return new Selection(rs.getObject("id", UUID.class), rs.getLong("github_installation_id"),
                    rs.getLong("github_repo_id"), rs.getString("full_name"), rs.getBoolean("verified"));
        }, workspaceId, projectId).stream().findFirst()
                .orElseThrow(() -> AiException.notFound("Connect a GitHub repository in this project first."));
    }

    void evict(UUID project) {
        synchronized (cache) {
            cache.keySet().removeIf(key -> key.projectId().equals(project));
        }
    }

    RepositorySourceIndex index(UUID projectId, Selection repo, SourceRevision revision) {
        CacheKey key = new CacheKey(projectId, repo, revision.sha());
        synchronized (cache) {
            RepositorySourceIndex hit = cache.get(key);
            if (hit != null) return hit;
        }
        if (!indexing.tryAcquire()) throw AiException.conflict("SOURCE_BUSY", "Other repositories are being indexed. Try again.");
        try {
            var index = RepositorySourceIndex.read(github.sourceArchive(repo.installationId(), revision, repo.verified()));
            synchronized (cache) {
                cache.put(key, index);
                while (cache.size() > MAX_CACHED_REVISIONS) cache.remove(cache.firstEntry().getKey());
            }
            return index;
        } finally {
            indexing.release();
        }
    }
}
