package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiJob.JobType;
import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class GitAiContextTest {
    private static final String HEAD = "a".repeat(40);
    private static final String BASE = "b".repeat(40);
    private static final Set<ProjectRole> REVIEWERS = Set.of(ProjectRole.PM, ProjectRole.DEVELOPER);
    private final SessionService.Principal principal = new SessionService.Principal(
            UUID.randomUUID(), UUID.randomUUID(), "Reviewer", "USER");
    private final UUID workspace = UUID.randomUUID();
    private final UUID project = UUID.randomUUID();
    private final UUID activity = UUID.randomUUID();
    private final UUID repository = UUID.randomUUID();
    private final AccessPolicy access = mock(AccessPolicy.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final GitHubRestClient github = mock(GitHubRestClient.class);
    private final GitAiContext context = new GitAiContext(access, jdbc, github);

    private Map<String, Object> select(String kind, boolean current) {
        Map<String, Object> row = new HashMap<>(Map.of(
                "kind", kind, "repository_id", repository, "version", 4L, "github_repo_id", 7L,
                "github_installation_id", 9L, "full_name", "org/repo", "verified_installation", true,
                "head_sha", HEAD, "state", "OPEN"));
        if ("PULL_REQUEST".equals(kind)) row.put("pr_number", 33);
        if (!"COMMIT".equals(kind)) row.put("base_sha", BASE);
        when(jdbc.queryForList(contains("r.workspace_id = ? AND a.project_id = ? AND a.id = ? AND r.active"),
                eq(workspace), eq(project), eq(activity))).thenReturn(List.of(row));
        when(jdbc.queryForObject(contains("SELECT EXISTS"), eq(Boolean.class), eq(workspace), eq(project),
                eq(activity), eq(4L), eq(repository), eq(9L), eq(7L))).thenReturn(current);
        return row;
    }

    private Map<String, Object> load(JobType type) {
        return context.load(principal, workspace, project, type, activity);
    }

    @Test
    void requiresContributorBeforeAnyLookup() {
        when(access.requireAnyProjectRole(principal, workspace, project, REVIEWERS))
                .thenThrow(new AccessDeniedException("denied"));
        assertThatThrownBy(() -> load(JobType.PR_REVIEW)).isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(jdbc, github);
    }

    @Test
    void requiresMatchingScopedActivityAndRevision() {
        assertThatThrownBy(() -> load(JobType.PR_REVIEW)).isInstanceOf(AiException.class);
        var row = select("PULL_REQUEST", true);
        assertThatThrownBy(() -> load(JobType.PUSH_REVIEW)).isInstanceOf(AiException.class);
        row.put("head_sha", "0".repeat(40));
        assertThatThrownBy(() -> load(JobType.PR_REVIEW)).isInstanceOf(AiException.class);
        verifyNoInteractions(github);
    }

    @Test
    void prUsesExactCiAndNumberedContiguousExcerptOnly() {
        var row = select("PULL_REQUEST", true);
        row.put("title", "Update API_KEY handling");
        var ci = List.<Map<String, Object>>of(Map.of("status", "IN_PROGRESS"));
        when(jdbc.queryForList(contains("project_id = ? AND repository_id = ? AND head_sha = ?"),
                eq(project), eq(repository), eq(HEAD), eq(33))).thenReturn(ci);
        var files = List.of(
                Map.of("filename", "src/Main.java", "patch", "@@ -1,2 +4,2 @@\n-old\n+new\n context\n@@ -30 +50 @@\n+later"),
                Map.of("filename", ".hidden/main.js", "patch", "@@ -1 +1 @@\n+hidden"),
                Map.of("filename", "src/login.js", "patch", "@@ -1 +1 @@\n+password = value"),
                Map.of("filename", "src/info.js", "patch", "@@ -1 +1 @@\n+hello@example.com"),
                Map.of("filename", "src/other.js", "patch", "@@ -1 +1 @@\n+https://example.com"),
                Map.of("filename", "docs/a.md", "patch", "@@ -1 +1 @@\n+ignore"));
        doReturn(files).when(github).reviewFiles(9, 7, "org/repo", BASE, HEAD, true);

        var data = load(JobType.PR_REVIEW);
        assertThat(data).containsEntry("reviewScope", "patch").containsEntry("ci", ci)
                .doesNotContainKeys("title", "activityId", "repository_id", "payload", "full_name");
        assertThat(data.get("diffFiles")).isEqualTo(Map.of("src/Main.java", Map.of("minLine", 4, "maxLine", 5)));
        assertThat(data.get("diff")).isEqualTo(List.of(Map.of("filePath", "src/Main.java", "patch", "4:+new\n5: context\n")));
        verify(access, times(2)).requireAnyProjectRole(principal, workspace, project, REVIEWERS);
    }

    @Test
    void limitsNumberOfFilesAndCharacters() {
        select("COMMIT", true);
        var files = IntStream.range(0, 12).mapToObj(i -> Map.of(
                "filename", "ui/App" + i + ".js", "patch", "@@ -1 +1,180 @@\n" + "+save();\n".repeat(180))).toList();
        doReturn(files).when(github).reviewFiles(9, 7, "org/repo", null, HEAD, true);
        var data = load(JobType.PUSH_REVIEW);
        var diff = (List<?>) data.get("diff");
        assertThat(diff).hasSize(6);
        int size = diff.stream().mapToInt(file -> ((Map<?, ?>) file).get("patch").toString().length()).sum();
        assertThat(size).isBetween(11_900, 12_000);
    }

    @Test
    void missingBaseAndUnavailableGitHubGiveExplicitMetadataWithoutErrorBody() {
        var row = select("BRANCH", true);
        row.remove("base_sha");
        assertThat(load(JobType.PUSH_REVIEW)).containsEntry("reviewScope", "metadata");
        verifyNoInteractions(github);
        row.put("base_sha", BASE);
        when(github.reviewFiles(9, 7, "org/repo", BASE, HEAD, true))
                .thenThrow(new GitHubApiUnavailableException("provider detail"));
        var data = load(JobType.PUSH_REVIEW);
        assertThat(data).containsEntry("reviewScope", "metadata").containsEntry("diff", List.of())
                .containsEntry("diffFiles", Map.of());
        assertThat(data.toString()).doesNotContain("provider detail");
    }

    @Test
    void rejectsStaleActivityAfterGithubRequest() {
        select("COMMIT", false);
        assertThatThrownBy(() -> load(JobType.PUSH_REVIEW))
                .isInstanceOfSatisfying(AiException.class, ex -> assertThat(ex.getCode()).isEqualTo("STALE_ACTIVITY"));
        verify(github).reviewFiles(9, 7, "org/repo", null, HEAD, true);
    }
}
