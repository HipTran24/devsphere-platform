package com.project.devsphere.operations.api.dto;

import java.time.Instant;
import java.util.List;

/** Outcome of an administrative cache eviction request. */
public record CacheEvictResponse(
        String scope,
        List<String> evictedCaches,
        String key,
        Instant evictedAt
) {}
