package com.project.devsphere.operations.infrastructure.cache;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Tiered Spring {@link CacheManager} backed by {@link RedisRespClient} JSON serialization when
 * Redis is enabled and healthy, with per-cache thread-safe bounded LRU+TTL in-memory fallback.
 */
@Component
public class DevSphereCacheManager implements CacheManager {

    private static final Logger log = LoggerFactory.getLogger(DevSphereCacheManager.class);

    public static final String CACHE_CONTROL_TOWER_CPM = "control-tower-cpm";
    public static final String CACHE_PROJECT_SUMMARY = "project-summary";
    public static final String CACHE_WORKSPACE_AI_CONFIG = "workspace-ai-config";

    public static final int DEFAULT_MAX_ENTRIES = 2000;

    static final Map<String, Duration> DEFAULT_CACHE_TTLS;
    static {
        Map<String, Duration> ttls = new LinkedHashMap<>();
        ttls.put(CACHE_CONTROL_TOWER_CPM, Duration.ofSeconds(30));
        ttls.put(CACHE_PROJECT_SUMMARY, Duration.ofSeconds(60));
        ttls.put(CACHE_WORKSPACE_AI_CONFIG, Duration.ofSeconds(60));
        DEFAULT_CACHE_TTLS = Collections.unmodifiableMap(ttls);
    }

    private final RedisRespClient redisClient;
    private final OperationsMetrics operationsMetrics;
    private final MeterRegistry meterRegistry;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final Map<String, DevSphereCache> caches;

    @Autowired
    public DevSphereCacheManager(
            RedisRespClient redisClient,
            ObjectProvider<OperationsMetrics> operationsMetricsProvider,
            ObjectProvider<MeterRegistry> meterRegistryProvider,
            @Autowired(required = false) ObjectMapper objectMapper) {
        this(
                redisClient,
                operationsMetricsProvider != null ? operationsMetricsProvider.getIfAvailable() : null,
                meterRegistryProvider != null ? meterRegistryProvider.getIfAvailable() : null,
                objectMapper,
                Clock.systemUTC(),
                DEFAULT_CACHE_TTLS,
                DEFAULT_MAX_ENTRIES
        );
    }

    public DevSphereCacheManager(RedisRespClient redisClient, MeterRegistry meterRegistry) {
        this(redisClient, null, meterRegistry, null, Clock.systemUTC(), DEFAULT_CACHE_TTLS, DEFAULT_MAX_ENTRIES);
    }

    public DevSphereCacheManager(
            RedisRespClient redisClient,
            MeterRegistry meterRegistry,
            Clock clock,
            int maxEntries) {
        this(redisClient, null, meterRegistry, null, clock, DEFAULT_CACHE_TTLS, maxEntries);
    }

    DevSphereCacheManager(
            RedisRespClient redisClient,
            OperationsMetrics operationsMetrics,
            MeterRegistry meterRegistry,
            ObjectMapper objectMapper,
            Clock clock,
            Map<String, Duration> cacheTtls,
            int maxEntries) {
        this.redisClient = Objects.requireNonNull(redisClient, "redisClient must not be null");
        this.operationsMetrics = operationsMetrics;
        this.meterRegistry = meterRegistry;
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper().findAndRegisterModules();
        this.clock = Objects.requireNonNull(clock, "clock must not be null");

        Map<String, DevSphereCache> created = new LinkedHashMap<>();
        for (Map.Entry<String, Duration> entry : cacheTtls.entrySet()) {
            created.put(entry.getKey(), new DevSphereCache(
                    entry.getKey(),
                    entry.getValue(),
                    Math.max(1, maxEntries)
            ));
        }
        this.caches = Collections.unmodifiableMap(created);
    }

    @Override
    public Cache getCache(String name) {
        if (name == null) {
            return null;
        }
        return caches.get(name);
    }

    @Override
    public Collection<String> getCacheNames() {
        return caches.keySet();
    }

    public CacheManagerStats stats() {
        List<CacheStats> entries = new ArrayList<>(caches.size());
        long totalHits = 0;
        long totalMisses = 0;
        long totalFallbackHits = 0;
        long totalErrors = 0;
        long totalEvictions = 0;

        for (DevSphereCache cache : caches.values()) {
            CacheStats s = cache.snapshot();
            entries.add(s);
            totalHits += s.hits();
            totalMisses += s.misses();
            totalFallbackHits += s.fallbackHits();
            totalErrors += s.errors();
            totalEvictions += s.evictions();
        }

        return new CacheManagerStats(
                redisClient.isEnabled(),
                redisClient.circuitState(),
                totalHits,
                totalMisses,
                totalFallbackHits,
                totalErrors,
                totalEvictions,
                Collections.unmodifiableList(entries),
                clock.instant()
        );
    }

    public void evictAll() {
        for (DevSphereCache cache : caches.values()) {
            cache.clear();
        }
    }

    private void recordRequestMetric(String cacheName, String outcome) {
        if (operationsMetrics != null) {
            operationsMetrics.recordCacheRequest(cacheName, outcome);
        } else if (meterRegistry != null) {
            Counter.builder(OperationsMetrics.CACHE_REQUESTS)
                    .description("Tiered cache lookup requests")
                    .tag("cache", boundedCacheTag(cacheName))
                    .tag("outcome", boundedOutcomeTag(outcome))
                    .register(meterRegistry)
                    .increment();
        }
    }

    private void recordEvictionMetric(String cacheName) {
        if (operationsMetrics != null) {
            operationsMetrics.recordCacheEviction(cacheName);
        } else if (meterRegistry != null) {
            Counter.builder(OperationsMetrics.CACHE_EVICTIONS)
                    .description("Tiered cache evictions")
                    .tag("cache", boundedCacheTag(cacheName))
                    .register(meterRegistry)
                    .increment();
        }
    }

    private static String boundedCacheTag(String cacheName) {
        return DEFAULT_CACHE_TTLS.containsKey(cacheName) ? cacheName : "unknown";
    }

    private static String boundedOutcomeTag(String outcome) {
        if (outcome == null) {
            return "unknown";
        }
        return switch (outcome) {
            case "hit", "miss", "fallback_hit", "error" -> outcome;
            default -> "unknown";
        };
    }

    public record CacheStats(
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

    public record CacheManagerStats(
            boolean redisEnabled,
            String redisCircuitState,
            long totalHits,
            long totalMisses,
            long totalFallbackHits,
            long totalErrors,
            long totalEvictions,
            List<CacheStats> caches,
            Instant capturedAt
    ) {}

    private final class DevSphereCache implements Cache {

        private final String name;
        private final Duration ttl;
        private final int maxEntries;
        private final BoundedLruTtlMap localStore;
        private final BoundedKeyTracker trackedRedisKeys;
        private final AtomicLong hits = new AtomicLong();
        private final AtomicLong misses = new AtomicLong();
        private final AtomicLong fallbackHits = new AtomicLong();
        private final AtomicLong errors = new AtomicLong();
        private final AtomicLong evictions = new AtomicLong();

        DevSphereCache(String name, Duration ttl, int maxEntries) {
            this.name = name;
            this.ttl = ttl;
            this.maxEntries = maxEntries;
            this.localStore = new BoundedLruTtlMap(maxEntries, ttl.toMillis(), clock);
            this.trackedRedisKeys = new BoundedKeyTracker(maxEntries);
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public Object getNativeCache() {
            return this;
        }

        @Override
        public ValueWrapper get(Object key) {
            Object value = getInternal(key, null);
            return value == null ? null : () -> value;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> T get(Object key, Class<T> type) {
            Object value = getInternal(key, type);
            if (value == null) {
                return null;
            }
            if (type != null && !type.isInstance(value)) {
                return objectMapper.convertValue(value, type);
            }
            return (T) value;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> T get(Object key, Callable<T> valueLoader) {
            Object existing = getInternal(key, null);
            if (existing != null) {
                return (T) existing;
            }
            try {
                T loaded = valueLoader.call();
                if (loaded != null) {
                    put(key, loaded);
                }
                return loaded;
            } catch (Exception ex) {
                throw new ValueRetrievalException(key, valueLoader, ex);
            }
        }

        private Object getInternal(Object key, Class<?> targetType) {
            if (key == null) {
                return null;
            }
            String keyStr = key.toString();

            if (!redisClient.isEnabled()) {
                Object local = localStore.getIfValid(keyStr);
                if (local != null) {
                    hits.incrementAndGet();
                    recordRequestMetric(name, "hit");
                    return local;
                }
                misses.incrementAndGet();
                recordRequestMetric(name, "miss");
                return null;
            }

            if (redisClient.isCircuitOpen()) {
                return fallbackLookup(keyStr);
            }

            String redisKey = redisKey(keyStr);
            RedisRespClient.OpResult<String> result = redisClient.getWithStatus(redisKey);
            return switch (result.status()) {
                case HIT -> {
                    try {
                        Class<?> deserializeAs = targetType != null ? targetType : Object.class;
                        Object parsed = objectMapper.readValue(result.value(), deserializeAs);
                        localStore.put(keyStr, parsed);
                        trackedRedisKeys.record(keyStr);
                        hits.incrementAndGet();
                        recordRequestMetric(name, "hit");
                        yield parsed;
                    } catch (JsonProcessingException ex) {
                        log.warn("Failed to deserialize cached value for cache={} key={}: {}", name, keyStr, ex.getClass().getSimpleName());
                        errors.incrementAndGet();
                        recordRequestMetric(name, "error");
                        yield null;
                    }
                }
                case MISS -> {
                    localStore.remove(keyStr);
                    trackedRedisKeys.remove(keyStr);
                    misses.incrementAndGet();
                    recordRequestMetric(name, "miss");
                    yield null;
                }
                case DISABLED -> {
                    Object local = localStore.getIfValid(keyStr);
                    if (local != null) {
                        hits.incrementAndGet();
                        recordRequestMetric(name, "hit");
                        yield local;
                    }
                    misses.incrementAndGet();
                    recordRequestMetric(name, "miss");
                    yield null;
                }
                case CIRCUIT_OPEN, ERROR -> fallbackLookup(keyStr);
            };
        }

        private Object fallbackLookup(String keyStr) {
            Object local = localStore.getIfValid(keyStr);
            if (local != null) {
                fallbackHits.incrementAndGet();
                recordRequestMetric(name, "fallback_hit");
                return local;
            }
            errors.incrementAndGet();
            recordRequestMetric(name, "error");
            return null;
        }

        @Override
        public void put(Object key, Object value) {
            if (key == null) {
                return;
            }
            if (value == null) {
                evict(key);
                return;
            }
            String keyStr = key.toString();
            localStore.put(keyStr, value);
            trackedRedisKeys.record(keyStr);

            if (redisClient.isEnabled() && !redisClient.isCircuitOpen()) {
                try {
                    String json = objectMapper.writeValueAsString(value);
                    redisClient.set(redisKey(keyStr), json, ttl.toMillis());
                } catch (JsonProcessingException ex) {
                    log.warn("Failed to serialize value for cache={} key={}: {}", name, keyStr, ex.getClass().getSimpleName());
                    errors.incrementAndGet();
                }
            }
        }

        @Override
        public void evict(Object key) {
            if (key == null) {
                return;
            }
            String keyStr = key.toString();
            localStore.remove(keyStr);
            trackedRedisKeys.remove(keyStr);
            if (redisClient.isEnabled() && !redisClient.isCircuitOpen()) {
                redisClient.del(redisKey(keyStr));
            }
            evictions.incrementAndGet();
            recordEvictionMetric(name);
        }

        @Override
        public void clear() {
            List<String> keysToDelete = new ArrayList<>(trackedRedisKeys.snapshotAndClear());
            for (String localKey : localStore.clearAndReturnKeys()) {
                if (!keysToDelete.contains(localKey)) {
                    keysToDelete.add(localKey);
                }
            }
            if (redisClient.isEnabled() && !redisClient.isCircuitOpen() && !keysToDelete.isEmpty()) {
                String[] redisKeys = keysToDelete.stream().map(this::redisKey).toArray(String[]::new);
                redisClient.del(redisKeys);
            }
            evictions.incrementAndGet();
            recordEvictionMetric(name);
        }

        CacheStats snapshot() {
            return new CacheStats(
                    name,
                    ttl.toSeconds(),
                    hits.get(),
                    misses.get(),
                    fallbackHits.get(),
                    errors.get(),
                    evictions.get(),
                    localStore.liveSize(),
                    maxEntries
            );
        }

        private String redisKey(String keyStr) {
            return name + ":" + keyStr;
        }
    }

    private static final class BoundedLruTtlMap {
        private final int maxEntries;
        private final long ttlMs;
        private final Clock clock;
        private final LinkedHashMap<String, LocalEntry> map;

        BoundedLruTtlMap(int maxEntries, long ttlMs, Clock clock) {
            this.maxEntries = maxEntries;
            this.ttlMs = ttlMs;
            this.clock = clock;
            this.map = new LinkedHashMap<>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, LocalEntry> eldest) {
                    return size() > BoundedLruTtlMap.this.maxEntries;
                }
            };
        }

        synchronized Object getIfValid(String key) {
            LocalEntry entry = map.get(key);
            if (entry == null) {
                return null;
            }
            if (clock.millis() >= entry.expiresAtMs()) {
                map.remove(key);
                return null;
            }
            return entry.value();
        }

        synchronized void put(String key, Object value) {
            long expiresAt = clock.millis() + Math.max(1L, ttlMs);
            map.put(key, new LocalEntry(value, expiresAt));
        }

        synchronized void remove(String key) {
            map.remove(key);
        }

        synchronized List<String> clearAndReturnKeys() {
            List<String> keys = new ArrayList<>(map.keySet());
            map.clear();
            return keys;
        }

        synchronized int liveSize() {
            long now = clock.millis();
            map.entrySet().removeIf(entry -> now >= entry.getValue().expiresAtMs());
            return map.size();
        }

        private record LocalEntry(Object value, long expiresAtMs) {}
    }

    private static final class BoundedKeyTracker {
        private final int maxEntries;
        private final LinkedHashMap<String, Boolean> keys;

        BoundedKeyTracker(int maxEntries) {
            this.maxEntries = maxEntries;
            this.keys = new LinkedHashMap<>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > BoundedKeyTracker.this.maxEntries;
                }
            };
        }

        synchronized void record(String key) {
            keys.put(key, Boolean.TRUE);
        }

        synchronized void remove(String key) {
            keys.remove(key);
        }

        synchronized List<String> snapshotAndClear() {
            List<String> snapshot = new ArrayList<>(keys.keySet());
            keys.clear();
            return snapshot;
        }
    }
}
