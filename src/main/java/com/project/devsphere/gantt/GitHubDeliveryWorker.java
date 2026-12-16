package com.project.devsphere.gantt;

import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
@Profile("gantt")
class GitHubDeliveryWorker {
    private final ProjectGitHubStore store;
    private final GitHubInstallation installation;
    private final GitHubAiReview ai;
    private final GitHubQualityGate gate;
    private final String baseFilter;
    private final String workFilter;
    private final boolean automate;

    GitHubDeliveryWorker(ProjectGitHubStore store, GitHubInstallation installation, GitHubAiReview ai, GitHubQualityGate gate,
                         @Value("${devsphere.github.automation-base:}") String baseFilter,
                         @Value("${devsphere.github.automation-work:}") String workFilter,
                         @Value("${devsphere.github.delivery-automation:true}") boolean automate) {
        this.store = store;
        this.installation = installation;
        this.ai = ai;
        this.gate = gate;
        this.baseFilter = baseFilter;
        this.workFilter = workFilter;
        this.automate = automate;
    }

    @Scheduled(fixedDelayString = "${devsphere.github.delivery-delay-ms:1000}", scheduler = "githubDeliveryScheduler")
    void drain() {
        for (String id : store.pendingDeliveries()) {
            try {
                var delivery = store.claimDelivery(id);
                if (delivery == null) continue;
                if (automate && installation.configured(delivery.project())) react(delivery);
                store.completeDelivery(id);
            } catch (ResponseStatusException failure) {
                String message = failure.getReason() == null ? "GitHub integration could not process this delivery." : failure.getReason();
                boolean throttled = failure.getStatusCode() == HttpStatus.TOO_MANY_REQUESTS;
                store.failDelivery(id, message, throttled ? 180 : 45);
                if (throttled) return;
            } catch (RuntimeException failure) {
                store.failDelivery(id, "GitHub delivery could not finish processing.", 45);
            }
        }
    }

    @Scheduled(fixedDelayString = "${devsphere.github.gate-recheck-ms:60000}", initialDelayString = "${devsphere.github.gate-recheck-ms:60000}",
            scheduler = "githubDeliveryScheduler")
    void refreshGates() {
        if (!automate) return;
        for (String project : store.connectedProjects()) {
            if (!installation.configured(project) || gate.policy(project) == null) continue;
            for (var pull : store.openPullsForSha(project, null).stream().limit(20).toList()) {
                try {
                    if (installation.pullTargets(project, store.repository(project), pull.number(), baseFilter)) {
                        if (ai.enabled(project)) reviewAndPublish(project, pull.number(), pull.sha());
                        else publish(project, pull.number(), pull.sha());
                    }
                } catch (ResponseStatusException failure) {
                    if (failure.getStatusCode() == HttpStatus.TOO_MANY_REQUESTS) return;
                }
            }
        }
    }

    private void react(ProjectGitHubStore.Delivery delivery) {
        var payload = delivery.payload();
        String project = delivery.project();
        switch (delivery.event()) {
            case "push" -> {
                String branch = payload.path("ref").asText();
                String sha = payload.path("after").asText();
                if (!payload.path("deleted").asBoolean() && branch.startsWith("refs/heads/")
                        && (workFilter.isBlank() || branch.equals("refs/heads/" + workFilter))
                        && sha.matches("[0-9a-f]{40}") && !sha.equals("0".repeat(40)) && ai.enabled(project)) {
                    review(project, "commit:" + sha, sha);
                }
            }
            case "pull_request", "pull_request_review" -> {
                var pull = payload.path("pull_request");
                long number = pull.path("number").asLong();
                String sha = pull.path("head").path("sha").asText();
                if (!"open".equals(pull.path("state").asText()) || !acceptsBase(pull.path("base").path("ref").asText())) return;
                if (delivery.event().equals("pull_request") && ai.enabled(project)
                        && List.of("opened", "synchronize", "reopened", "edited").contains(payload.path("action").asText())) {
                    reviewAndPublish(project, number, sha);
                } else publish(project, number, sha);
            }
            case "workflow_run", "workflow_job" -> {
                var activity = payload.path(delivery.event());
                String sha = activity.path("head_sha").asText();
                if (delivery.event().equals("workflow_run") && activity.path("id").asLong() > 0 && "completed".equals(activity.path("status").asText())
                        && (workFilter.isBlank() || workFilter.equals(activity.path("head_branch").asText()))) {
                    collectEvidence(project, activity.path("id").asLong(), activity.path("run_attempt").asInt(1));
                }
                if (gate.policy(project) == null) return;
                for (var pull : store.openPullsForSha(project, sha)) {
                    if (installation.pullTargets(project, store.repository(project), pull.number(), baseFilter)) {
                        if (delivery.event().equals("workflow_run") && ai.enabled(project)) reviewAndPublish(project, pull.number(), sha);
                        else publish(project, pull.number(), sha);
                    }
                }
            }
            default -> { }
        }
    }

    private boolean acceptsBase(String branch) {
        return baseFilter.isBlank() || baseFilter.equals(branch);
    }

    private void publish(String project, long number, String sha) {
        if (number > 0 && gate.policy(project) != null) {
            var current = store.details(project, "pr:" + number).item().activity();
            if (current.sha().equals(sha) && current.status().equals("open")) gate.publish(project, number, sha, false);
        }
    }

    private void reviewAndPublish(String project, long number, String sha) {
        try { review(project, "pr:" + number, sha); }
        finally { publish(project, number, sha); }
    }

    private void review(String project, String id, String sha) {
        try { ai.reviewAndReport(project, id, sha); }
        catch (ResponseStatusException failure) {
            if (!List.of(HttpStatus.NOT_FOUND, HttpStatus.CONFLICT, HttpStatus.UNPROCESSABLE_CONTENT).contains(failure.getStatusCode())) throw failure;
        }
    }

    private void collectEvidence(String project, long runId, int attempt) {
        var detail = store.runAttempt(project, runId, attempt);
        var run = detail.item().activity();
        if (run.workflowId() != detail.repository().workflowId()) return;
        var reports = installation.runDetails(project, detail.repository(), runId, attempt);
        for (var artifact : reports.artifacts()) {
            if (!artifact.expired() && GitHubInstallation.attemptArtifactName(artifact.name(), attempt)
                    && store.evidence(project, run, artifact.id()) == null
                    && installation.isAttemptArtifact(project, detail.repository(), run, artifact.id())) {
                store.saveEvidence(project, run, artifact.id(), installation.artifactSummary(project, detail.repository(), runId, artifact.id()));
            }
        }
    }
}
