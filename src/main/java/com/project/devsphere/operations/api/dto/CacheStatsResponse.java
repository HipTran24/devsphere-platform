package com.project.devsphere.operations.api.dto;

import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;

import java.time.Instant;
import java.util.List;

/** Snapshot of tiered cache metrics and Redis circuit-breaker state for operations administrators. */
public record CacheStatsResponse(
        boolean redisEnabled,
        String redisCircuitState,
        long totalHits,
        long totalMisses,
        long totalFallbackHits,
        long totalErrors,
        long totalEvictions,
        List<CacheRegionStats> caches,
        Instant capturedAt
) {

    public record CacheRegionStats(
            String name,
            long ttlSeconds,
            long hits,
            long misses,
            long fallbackHits,
            long errors,
            long evictions,
            int localEntries,
            int maxEntries
    ) {}

    public static CacheStatsResponse from(DevSphereCacheManager.CacheManagerStats stats) {
        List<CacheRegionStats> regions = stats.caches().stream()
                .map(c -> new CacheRegionStats(
                        c.name(),
                        c.ttlSeconds(),
                        c.hits(),
                        c.misses(),
                        c.fallbackHits(),
                        c.errors(),
                        c.evictions(),
                        c.localEntries(),
                        c.maxEntries()
                ))
                .toList();
        return new CacheStatsResponse(
                stats.redisEnabled(),
                stats.redisCircuitState(),
                stats.totalHits(),
                stats.totalMisses(),
                stats.totalFallbackHits(),
                stats.totalErrors(),
                stats.totalEvictions(),
                regions,
                stats.capturedAt()
        );
    }
}
