package com.project.devsphere.operations.infrastructure.cache;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cache.Cache;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.Objects;
import java.util.UUID;

/**
 * Coordinates cache invalidations with database transaction boundaries so external Redis I/O
 * never executes inside an active DB write transaction and rolled-back transactions never evict
 * cached entries.
 */
@Component
public class PostCommitCacheEvictor {

    private static final Logger log = LoggerFactory.getLogger(PostCommitCacheEvictor.class);

    private final DevSphereCacheManager cacheManager;

    public PostCommitCacheEvictor(DevSphereCacheManager cacheManager) {
        this.cacheManager = Objects.requireNonNull(cacheManager, "cacheManager must not be null");
    }

    public void evictProjectCaches(UUID projectId) {
        if (projectId == null) {
            return;
        }
        String key = projectId.toString();
        runAfterCommitOrNow(() -> {
            evictKey(DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM, key);
            evictKey(DevSphereCacheManager.CACHE_PROJECT_SUMMARY, key);
        });
    }

    public void evictWorkspaceCaches(UUID workspaceId) {
        if (workspaceId == null) {
            return;
        }
        String key = workspaceId.toString();
        runAfterCommitOrNow(() -> evictKey(DevSphereCacheManager.CACHE_WORKSPACE_AI_CONFIG, key));
    }

    private void runAfterCommitOrNow(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    safeRun(action);
                }
            });
        } else {
            safeRun(action);
        }
    }

    private void safeRun(Runnable action) {
        try {
            action.run();
        } catch (RuntimeException ex) {
            log.warn("Post-commit cache eviction failed: {}", ex.getClass().getSimpleName());
        }
    }

    private void evictKey(String cacheName, String key) {
        Cache cache = cacheManager.getCache(cacheName);
        if (cache != null) {
            cache.evict(key);
        }
    }
}
