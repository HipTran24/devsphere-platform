package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/** Build a bounded review snapshot from the selected activity and its exact CI revision. */
@Service
public class GitAiContext {
    private static final Set<ProjectRole> REVIEWERS = Set.of(ProjectRole.PM, ProjectRole.DEVELOPER);
    private static final int MAX_FILES = 6;
    private static final int MAX_CHARS = 12_000;
    private static final Pattern SOURCE_FILE = Pattern.compile(
            "(?i).+\\.(?:[cm]?[jt]sx?|java|kt|kts|scala|go|rs|py|php|rb|c|h|cpp|hpp|cs|swift|vue|svelte|css|scss|html|sql|dart)$");
    private static final Pattern SENSITIVE_PATH = Pattern.compile(
            "(?i)(?:^|/)\\.|\\\\|[\\p{Cntrl}]|(?:secret|credential|password|token|private[_-]?key|\\.min\\.|node_modules/|vendor/)");
    private static final Pattern SENSITIVE_TEXT = Pattern.compile(
            "(?i)-----BEGIN |(?:secret|passw(?:or)?d|api[_ -]?key|private[_ -]?key|access[_ -]?key|token|authorization|bearer|cookie|credential)"
            + "|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA|ASIA)[\\w-]{8,}"
            + "|[a-z0-9_+/=-]{32,}|\\S@\\S|://|eyJ[\\w-]+\\.eyJ");
    private static final Pattern HUNK = Pattern.compile("^@@ -\\d+(?:,\\d+)? \\+(\\d{1,8})(?:,\\d+)? @@.*$");
    private static final String SELECT_ACTIVITY = """
            SELECT a.kind, left(a.title, 240) AS title, a.state, a.pr_number,
                   a.repository_id, a.version, r.github_installation_id, r.github_repo_id, r.full_name,
                   CASE WHEN a.kind = 'PULL_REQUEST' THEN a.pr_head_sha ELSE a.commit_sha END AS head_sha,
                   CASE WHEN a.kind = 'PULL_REQUEST' THEN a.payload #>> '{base,sha}'
                        WHEN a.kind = 'BRANCH' THEN a.payload ->> 'before' END AS base_sha,
                   EXISTS (
                       SELECT 1 FROM github_events e
                        WHERE e.repository_id = r.id AND e.project_id = a.project_id
                          AND e.process_status = 'DONE'
                          AND e.payload #>> '{repository,id}' = r.github_repo_id::text
                          AND e.payload #>> '{installation,id}' = r.github_installation_id::text
                   ) AS verified_installation
              FROM github_activities a JOIN github_repositories r
                ON a.repository_id = r.id AND r.project_id = a.project_id
             WHERE r.workspace_id = ? AND a.project_id = ? AND a.id = ? AND r.active
            """;

    private final AccessPolicy access;
    private final JdbcTemplate jdbc;
    private final GitHubRestClient github;

    public GitAiContext(AccessPolicy access, JdbcTemplate jdbc, GitHubRestClient github) {
        this.access = access;
        this.jdbc = jdbc;
        this.github = github;
    }

    public Map<String, Object> load(SessionService.Principal principal, UUID workspaceId, UUID projectId,
                                    AiJob.JobType type, UUID targetId) {
        access.requireAnyProjectRole(principal, workspaceId, projectId, REVIEWERS);
        if (targetId == null || (type != AiJob.JobType.PR_REVIEW && type != AiJob.JobType.PUSH_REVIEW)) {
            throw AiException.invalidInput("Select a GitHub activity to review.");
        }
        var rows = jdbc.queryForList(SELECT_ACTIVITY, workspaceId, projectId, targetId);
        if (rows.isEmpty()) throw AiException.notFound("GitHub activity is unavailable.");
        var row = rows.getFirst();
        String kind = (String) row.get("kind");
        boolean pr = type == AiJob.JobType.PR_REVIEW;
        if (pr ? !"PULL_REQUEST".equals(kind) || row.get("pr_number") == null
                : !"COMMIT".equals(kind) && !"BRANCH".equals(kind)) {
            throw AiException.invalidInput("The selected activity does not match the review type.");
        }
        String head = (String) row.get("head_sha");
        if (!validSha(head)) throw AiException.invalidInput("Sync the repository to obtain a head SHA.");

        Map<String, Object> context = new LinkedHashMap<>();
        context.put("schemaVersion", 1);
        context.put("headSha", head);
        if (validSha((String) row.get("base_sha"))) context.put("baseSha", row.get("base_sha"));
        context.put("kind", kind);
        if (pr) context.put("prNumber", row.get("pr_number"));
        String title = (String) row.get("title");
        if (title != null && !SENSITIVE_TEXT.matcher(title).find()) context.put("title", title);
        context.put("state", row.get("state"));
        context.put("ci", jdbc.queryForList("""
                SELECT status, conclusion, github_run_id AS "runId", run_attempt AS attempt,
                       completed_at::text AS "completedAt" FROM ci_runs
                 WHERE project_id = ? AND repository_id = ? AND head_sha = ?
                   AND (pr_number IS NULL OR pr_number = ?)
                 ORDER BY created_at DESC LIMIT 8
                """, projectId, row.get("repository_id"), head, row.get("pr_number")));

        List<?> files = fetchFiles(row, kind, head);
        // A network request can take time, even when it falls back to metadata.
        access.requireAnyProjectRole(principal, workspaceId, projectId, REVIEWERS);
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM github_activities a JOIN github_repositories r
                  ON r.id = a.repository_id AND r.project_id = a.project_id
                 WHERE r.workspace_id = ? AND a.project_id = ? AND a.id = ? AND r.active
                   AND a.version = ? AND r.id = ? AND r.github_installation_id = ? AND r.github_repo_id = ?)
                """, Boolean.class, workspaceId, projectId, targetId, row.get("version"), row.get("repository_id"),
                row.get("github_installation_id"), row.get("github_repo_id")))) {
            throw AiException.conflict("STALE_ACTIVITY", "GitHub activity changed. Refresh and retry.");
        }
        addDiff(context, files);
        context.put("returnedFileCount", files.size());
        context.put("reviewedFileCount", ((Map<?, ?>) context.get("diffFiles")).size());
        return context;
    }

    private List<?> fetchFiles(Map<String, Object> row, String kind, String head) {
        String base = (String) row.get("base_sha");
        if (!"COMMIT".equals(kind) && !validSha(base)) return List.of();
        try {
            return github.reviewFiles((long) row.get("github_installation_id"), (long) row.get("github_repo_id"),
                    (String) row.get("full_name"), base, head, (boolean) row.get("verified_installation"));
        } catch (GitHubApiUnavailableException ex) {
            // CI and the activity are still useful. Never forward a provider error body.
            return List.of();
        }
    }

    UUID activeActivityRepository(UUID workspaceId, UUID projectId, UUID activityId) {
        return jdbc.queryForList("""
                SELECT r.id FROM github_activities a JOIN github_repositories r
                  ON r.project_id = a.project_id AND r.id = a.repository_id
                WHERE r.workspace_id = ? AND a.project_id = ? AND a.id = ? AND r.active
                """, UUID.class, workspaceId, projectId, activityId).stream().findFirst()
                .orElseThrow(() -> AiException.notFound("GitHub activity is unavailable."));
    }

    private static boolean validSha(String sha) {
        return sha != null && sha.matches("[a-f0-9]{40}") && !sha.equals("0".repeat(40));
    }

    private static void addDiff(Map<String, Object> context, List<?> files) {
        var excerpts = new ArrayList<Map<String, String>>();
        var bounds = new LinkedHashMap<String, Map<String, Integer>>();
        int remaining = MAX_CHARS;
        for (Object entry : files) {
            if (bounds.size() >= MAX_FILES || remaining < 64) break;
            if (!(entry instanceof Map<?, ?> file) || !(file.get("filename") instanceof String name)
                    || !(file.get("patch") instanceof String patch) || name.length() > 200
                    || patch.length() > 128_000 || name.startsWith("/") || name.contains("..") || !SOURCE_FILE.matcher(name).matches()
                    || SENSITIVE_PATH.matcher(name).find() || SENSITIVE_TEXT.matcher(name).find()
                    || SENSITIVE_TEXT.matcher(patch).find() || bounds.containsKey(name)) continue;
            // One contiguous hunk per file, so every line inside the validation bounds was shown.
            var body = new StringBuilder();
            int start = 0, end = 0, line = 0;
            for (var iterator = patch.lines().iterator(); iterator.hasNext();) {
                String value = iterator.next();
                var header = HUNK.matcher(value);
                if (header.matches()) {
                    if (start != 0) break;
                    line = Integer.parseInt(header.group(1));
                    continue;
                }
                if (line <= 0 || (!value.startsWith("+") && !value.startsWith(" "))) continue;
                if (value.length() + 12 > remaining) break;
                if (start == 0) start = line;
                end = line++;
                String numbered = end + ":" + value + "\n";
                body.append(numbered);
                remaining -= numbered.length();
            }
            if (!body.isEmpty()) {
                bounds.put(name, Map.of("minLine", start, "maxLine", end));
                excerpts.add(Map.of("filePath", name, "patch", body.toString()));
            }
        }
        context.put("reviewScope", excerpts.isEmpty() ? "metadata" : "patch");
        context.put("diffFiles", bounds);
        context.put("diff", excerpts);
    }
}
