package com.project.devsphere.gantt;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("gantt")
class GitHubQualityGate {
    static final String CHECK_NAME = "DevSphere Quality Gate";

    record Policy(int approvals, List<String> requiredJobs, Integer minimumCoverage, Boolean requireAi) {
        Policy {
            minimumCoverage = minimumCoverage == null ? 0 : minimumCoverage;
            requireAi = Boolean.TRUE.equals(requireAi);
        }
    }
    record Condition(String name, String status, String detail) {}
    record Result(String sha, String status, List<Condition> conditions) {}

    private final JdbcTemplate db;
    private final ProjectGitHubStore github;
    private final GitHubReviews reviews;
    private final GitHubInstallation installation;
    private final GitHubAiReview ai;
    private final ObjectMapper json;

    GitHubQualityGate(JdbcTemplate db, ProjectGitHubStore github, GitHubReviews reviews, GitHubInstallation installation, GitHubAiReview ai,
                      ObjectMapper json) {
        this.db = db;
        this.github = github;
        this.reviews = reviews;
        this.installation = installation;
        this.ai = ai;
        this.json = json;
    }

    Policy policy(String project) {
        return db.query("""
                select approvals, required_jobs, minimum_coverage, require_ai from github_gate_policies where project_id = ?
                """, (row, index) -> new Policy(row.getInt(1), row.getString(2).lines().toList(), row.getInt(3), row.getBoolean(4)), project)
                .stream().findFirst().orElse(null);
    }

    @Transactional
    Policy savePolicy(String project, Policy input) {
        if (github.repository(project) == null) throw new ResponseStatusException(HttpStatus.CONFLICT, "Connect a repository first.");
        if (input.minimumCoverage() < 0 || input.minimumCoverage() > 100 || (input.requireAi() && !ai.enabled(project))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Coverage must be 0 to 100 and AI Review must be enabled before requiring it.");
        }
        if (input.approvals() < 0 || input.approvals() > 10 || input.requiredJobs() == null
                || input.requiredJobs().size() > 20 || input.requiredJobs().stream().anyMatch(name ->
                name == null || name.isBlank() || name.length() > 120 || name.lines().count() != 1 || name.indexOf('\r') >= 0 || name.indexOf('\n') >= 0)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose 0 to 10 reviewers and up to 20 valid job names.");
        }
        var names = input.requiredJobs().stream().map(String::strip).distinct().toList();
        db.queryForObject("select id from gantt_projects where id = ? for update", String.class, project);
        String jobs = String.join("\n", names);
        if (db.update("""
                update github_gate_policies set approvals = ?, required_jobs = ?, minimum_coverage = ?, require_ai = ? where project_id = ?
                """, input.approvals(), jobs, input.minimumCoverage(), input.requireAi(), project) == 0) {
            db.update("insert into github_gate_policies (project_id, approvals, required_jobs, minimum_coverage, require_ai) values (?, ?, ?, ?, ?)",
                    project, input.approvals(), jobs, input.minimumCoverage(), input.requireAi());
        }
        return new Policy(input.approvals(), names, input.minimumCoverage(), input.requireAi());
    }

    Result evaluate(String project, long number) {
        var details = github.details(project, "pr:" + number);
        var pull = details.item().activity();
        var policy = policy(project);
        if (policy == null) return new Result(pull.sha(), "not_configured", List.of());
        var conditions = new ArrayList<Condition>();
        var run = details.currentRuns().stream().map(ProjectGitHubStore.Item::activity)
                .filter(item -> item.workflowId() == details.repository().workflowId()
                        && List.of("push", "pull_request").contains(item.event()))
                .max(Comparator.comparingLong(ProjectGitHubStore.Activity::runNumber)
                        .thenComparingInt(ProjectGitHubStore.Activity::attempt)).orElse(null);
        conditions.add(condition(details.repository().workflowName(), run == null ? null : run.status(),
                run == null ? null : run.conclusion()));
        var jobs = run == null || policy.requiredJobs().isEmpty() ? List.<ProjectGitHubStore.Activity>of()
                : github.details(project, run.id()).jobs().stream().map(ProjectGitHubStore.Item::activity)
                    .filter(job -> job.kind().equals("job")).toList();
        var reports = run == null || policy.minimumCoverage() == 0
                ? List.<GitHubArtifactSummary.Summary>of() : github.evidence(project, run);
        boolean needJobs = policy.requiredJobs().stream().anyMatch(name -> jobs.stream().noneMatch(job -> name.equals(job.title())));
        boolean needCoverage = policy.minimumCoverage() > 0 && reports.stream().noneMatch(report -> report.linesCovered() != null);
        GitHubInstallation.RunDetails live = null;
        if (run != null && "completed".equals(run.status()) && (needJobs || needCoverage)) {
            try { live = installation.runDetails(project, details.repository(), run.number(), run.attempt()); }
            catch (ResponseStatusException ignored) { /* Missing evidence remains pending. */ }
        }
        for (String name : policy.requiredJobs()) {
            var job = jobs.stream().filter(candidate -> name.equals(candidate.title())).findFirst().orElse(null);
            var remote = live == null ? null : live.jobs().stream().filter(candidate -> name.equals(candidate.name())).findFirst().orElse(null);
            conditions.add(remote != null ? condition(name, remote.status(), remote.conclusion())
                    : condition(name, job == null ? null : job.status(), job == null ? null : job.conclusion()));
        }
        if (policy.minimumCoverage() > 0) {
            if (needCoverage && live != null) {
                for (var artifact : live.artifacts()) {
                    if (artifact.expired() || !artifact.name().equals("devsphere-tests-" + run.attempt())) continue;
                    try {
                        if (installation.isAttemptArtifact(project, details.repository(), run, artifact.id())) {
                            var summary = installation.artifactSummary(project, details.repository(), run.number(), artifact.id());
                            github.saveEvidence(project, run, artifact.id(), summary);
                        }
                    } catch (ResponseStatusException ignored) { /* An unavailable report cannot satisfy the gate. */ }
                }
                reports = github.evidence(project, run);
            }
            var coverage = reports.stream().filter(report -> report.linesCovered() != null && report.linesMissed() != null
                    && report.linesCovered() + report.linesMissed() > 0).toList();
            if (coverage.size() != 1) {
                conditions.add(new Condition("Line coverage", "pending", "Waiting for one verified coverage report for this run attempt."));
            } else {
                var report = coverage.getFirst();
                double percentage = 100.0 * report.linesCovered() / (report.linesCovered() + report.linesMissed());
                conditions.add(new Condition("Line coverage", percentage >= policy.minimumCoverage() ? "passed" : "failed",
                        "%.1f%% · minimum %d%%".formatted(percentage, policy.minimumCoverage())));
            }
        }
        var review = ai.result(project, pull.id(), pull.sha());
        if (policy.requireAi() || review != null) {
            var resolutions = ai.resolutions(project, pull.id(), pull.sha()).stream().map(GitHubAiReview.Resolution::index).toList();
            long blockers = review == null ? 0 : java.util.stream.IntStream.range(0, review.findings().size())
                    .filter(index -> !resolutions.contains(index) && "blocker".equals(review.findings().get(index).severity())).count();
            conditions.add(new Condition("AI Review", blockers > 0 ? "failed"
                    : policy.requireAi() && (review == null || review.limited()) ? "pending" : "passed",
                    blockers > 0 ? blockers + " unresolved blocker findings" : review == null ? "Waiting for a review of this SHA."
                            : review.limited() ? "The reviewed diff was limited." : "No unresolved blockers."));
        }
        var human = reviews.summary(project, details.repository(), pull);
        conditions.add(new Condition("Human review", human.changesRequested() > 0 ? "failed"
                : human.approvals() >= policy.approvals() && !"verification_unavailable".equals(human.status()) ? "passed" : "pending",
                human.approvals() + "/" + policy.approvals() + " approvals · " + human.changesRequested() + " changes requested"));
        String status = conditions.stream().anyMatch(value -> value.status().equals("failed")) ? "failed"
                : conditions.stream().allMatch(value -> value.status().equals("passed")) ? "passed" : "pending";
        return new Result(pull.sha(), status, List.copyOf(conditions));
    }

    Result publish(String project, long number, String expectedSha) {
        return publish(project, number, expectedSha, true);
    }

    synchronized Result publish(String project, long number, String expectedSha, boolean force) {
        var result = evaluate(project, number);
        var details = github.details(project, "pr:" + number);
        if (!result.sha().equals(expectedSha) || !result.sha().equals(details.item().activity().sha())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The pull request changed. Refresh and try again.");
        }
        if (result.status().equals("not_configured")) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Configure the Quality Gate before publishing a check.");
        }
        String value = json.writeValueAsString(result);
        var previous = db.queryForList("select result from github_gate_publications where project_id = ? and pull_number = ?",
                String.class, project, number).stream().findFirst().orElse(null);
        if (!force && value.equals(previous)) return result;
        installation.publishGate(project, details.repository(), number, result);
        if (db.update("update github_gate_publications set result = ? where project_id = ? and pull_number = ?",
                value, project, number) == 0) {
            db.update("insert into github_gate_publications values (?, ?, ?)", project, number, value);
        }
        return result;
    }

    private static Condition condition(String name, String status, String conclusion) {
        if (status == null) return new Condition(name, "pending", "Waiting for evidence on this SHA.");
        if (!"completed".equals(status)) return new Condition(name, "pending", status);
        return new Condition(name, "success".equals(conclusion) ? "passed" : "failed", conclusion);
    }
}
