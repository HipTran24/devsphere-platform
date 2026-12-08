package com.project.devsphere.operations.api.dto;

/** Optional JSON payload for targeted administrative cache eviction. */
public record CacheEvictRequest(
        String cacheName,
        String key
) {}
