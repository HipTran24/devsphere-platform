package com.project.devsphere.ai.application;

import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@Component
public class RepositoryScanWorker {
    private final RepositoryScanService scans;
    private final RepositoryAiSource source;
    private final AtomicBoolean busy = new AtomicBoolean();

    public RepositoryScanWorker(RepositoryScanService scans, RepositoryAiSource source) {
        this.scans = scans;
        this.source = source;
    }

    @Scheduled(fixedDelayString = "${devsphere.ai.scan-delay-ms:5000}")
    public void poll() {
        if (!busy.compareAndSet(false, true)) return;
        Thread.startVirtualThread(() -> {
            try {
                runNext();
            } finally {
                busy.set(false);
            }
        });
    }

    public void runNext() {
        var job = scans.claim();
        if (job == null) return;
        try {
            var repo = scans.verify(job);
            var heads = source.branches(repo);
            var pending = scans.prepare(job, heads);
            int failures = 0;
            // Bound parallel archive reads and reuse one inventory for identical commits.
            try (var pool = Executors.newFixedThreadPool(2, Thread.ofVirtual().factory())) {
                for (int i = 0; i < pending.size(); i += 2) {
                    var pair = pending.subList(i, Math.min(i+2, pending.size()));
                    var futures = pair.stream().map(h -> pool.submit(() -> process(job, repo, h))).toList();
                    for (var future : futures) {
                        try {
                            if (!future.get()) failures++;
                        } catch (java.util.concurrent.ExecutionException ex) {
                            if (ex.getCause() instanceof RuntimeException cause) throw cause;
                            throw new IllegalStateException("Scan interrupted.");
                        }
                    }
                }
            }
            scans.verify(job);
            scans.finish(job,failures == 0 ? "READY" : "PARTIAL",null,true);
        } catch (AccessDeniedException ex) {
            scans.finish(job,"FAILED","AI_ACCESS_REQUIRED",false);
        } catch (AiException ex) {
            scans.finish(job,"FAILED",ex.getCode(),false);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            scans.finish(job,"FAILED","SOURCE_BUSY",true);
        } catch (GitHubApiUnavailableException ex) {
            scans.finish(job,"FAILED","SOURCE_UNAVAILABLE",true);
        } catch (RuntimeException ex) {
            // Do not include remote URLs, access credentials or repository names in logs.
            org.slf4j.LoggerFactory.getLogger(RepositoryScanWorker.class)
                    .warn("Repository indexing failed ({})", ex.getClass().getSimpleName());
            scans.finish(job,"FAILED","SOURCE_INDEX_INVALID",false);
        }
    }

    private boolean process(RepositoryScanService.Job job, RepositoryAiSource.Selection repo, SourceRevision head) {
        scans.verify(job);
        try {
            var graph = source.index(job.project(),repo,head).graph();
            scans.save(job,head,graph);
            return true;
        } catch (GitHubApiUnavailableException ex) {
            scans.failedHead(job,head,"SOURCE_UNAVAILABLE");
        } catch (AiException ex) {
            if (!ex.getCode().startsWith("SOURCE_")) throw ex;
            scans.failedHead(job,head,ex.getCode());
        }
        return false;
    }
}
