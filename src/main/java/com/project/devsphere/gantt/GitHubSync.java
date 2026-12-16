package com.project.devsphere.gantt;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.springframework.context.annotation.Profile;
import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
@Profile("gantt")
@EnableScheduling
class GitHubSync {
    @Bean
    static ThreadPoolTaskScheduler githubDeliveryScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setThreadNamePrefix("github-delivery-");
        return scheduler;
    }
    private final ProjectGitHubStore store;
    private final GitHubInstallation installation;
    private final boolean reconcile;
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(16), Thread.ofPlatform().daemon().name("github-sync-", 0).factory());

    GitHubSync(ProjectGitHubStore store, GitHubInstallation installation,
               @Value("${devsphere.github.scheduled-sync:false}") boolean reconcile) {
        this.store = store;
        this.installation = installation;
        this.reconcile = reconcile;
    }

    @Scheduled(fixedDelayString = "${devsphere.github.sync-delay-ms:1800000}", initialDelayString = "${devsphere.github.sync-delay-ms:1800000}")
    void reconcile() {
        if (!reconcile) return;
        store.connectedProjects().stream().filter(installation::configured).forEach(this::start);
    }

    ProjectGitHubStore.Health start(String project) {
        String id = store.startSync(project);
        if (id != null) {
            try { executor.execute(() -> run(project, id)); }
            catch (RejectedExecutionException failure) { store.failSync(project, id, "GitHub sync is busy. Try again shortly."); }
        }
        return store.health(project);
    }

    private void run(String project, String id) {
        try {
            var cursor = store.syncCursor(project);
            var repository = store.repository(project);
            var result = cursor == null ? installation.backfill(project, repository) : installation.backfill(project, repository, cursor);
            store.applySync(project, id, result);
        } catch (ResponseStatusException failure) {
            store.failSync(project, id, failure.getReason());
        } catch (RuntimeException failure) {
            store.failSync(project, id, "GitHub activity could not be synchronized. Try again.");
        }
    }

    @PreDestroy
    void shutdown() { executor.shutdownNow(); }
}
