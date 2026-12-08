package com.project.devsphere.identity.application;

import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * Fixed-window distributed rate limiter backed by {@link RedisRespClient} ({@code INCR} + {@code PEXPIRE})
 * with thread-safe bounded LRU+TTL in-memory fallback when Redis is disabled or fails open.
 *
 * <p>Redis keys use {@code devsphere:rl:<bucket>:<sha256Subject>} so raw emails and IP addresses
 * are never stored in Redis keys or logs.</p>
 */
@Component
public class DistributedRateLimiter {

    static final int MAX_LOCAL_ENTRIES = 10_000;
    private static final String KEY_NAMESPACE = "devsphere:rl:";

    private final RedisRespClient redisClient;
    private final Clock clock;
    private final Map<String, WindowEntry> localCounters = new LinkedHashMap<>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, WindowEntry> eldest) {
            return size() > MAX_LOCAL_ENTRIES;
        }
    };

    @Autowired
    public DistributedRateLimiter(ObjectProvider<RedisRespClient> redisClientProvider) {
        this(redisClientProvider != null ? redisClientProvider.getIfAvailable() : null, Clock.systemUTC());
    }

    public DistributedRateLimiter(RedisRespClient redisClient) {
        this(redisClient, Clock.systemUTC());
    }

    public DistributedRateLimiter(RedisRespClient redisClient, Clock clock) {
        this.redisClient = redisClient;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /**
     * Increments the fixed-window counter for {@code (bucket, subject)} and returns {@link Duration#ZERO}
     * if permitted, or the remaining wait duration if {@code maxAttempts} is exceeded.
     */
    public Duration retryAfter(String bucket, String subject, int maxAttempts, Duration window) {
        if (maxAttempts <= 0) {
            throw new IllegalArgumentException("maxAttempts must be positive");
        }
        if (window == null || window.isZero() || window.isNegative()) {
            throw new IllegalArgumentException("window must be positive");
        }

        long windowMillis = Math.max(1L, window.toMillis());
        String key = buildRedisKey(bucket, subject);

        if (redisClient != null && redisClient.isEnabled() && !redisClient.isCircuitOpen()) {
            Long count = redisClient.incr(key);
            if (count != null) {
                if (count == 1L) {
                    redisClient.pexpire(key, windowMillis);
                }
                if (count <= maxAttempts) {
                    return Duration.ZERO;
                }
                long pttlMs = redisClient.pttl(key);
                if (pttlMs == -1L) {
                    redisClient.pexpire(key, windowMillis);
                    pttlMs = windowMillis;
                } else if (pttlMs <= 0L) {
                    pttlMs = 1000L;
                }
                return Duration.ofMillis(pttlMs);
            }
        }

        return retryAfterInMemory(key, maxAttempts, windowMillis);
    }

    private Duration retryAfterInMemory(String key, int maxAttempts, long windowMillis) {
        long nowMs = clock.millis();
        synchronized (localCounters) {
            WindowEntry existing = localCounters.get(key);
            if (existing == null || nowMs >= existing.expiresAtMs()) {
                localCounters.put(key, new WindowEntry(nowMs + windowMillis, 1));
                return Duration.ZERO;
            }
            int updatedCount = existing.count() + 1;
            localCounters.put(key, new WindowEntry(existing.expiresAtMs(), updatedCount));
            if (updatedCount <= maxAttempts) {
                return Duration.ZERO;
            }
            long remainingMs = Math.max(1L, existing.expiresAtMs() - nowMs);
            return Duration.ofMillis(remainingMs);
        }
    }

    static String buildRedisKey(String bucket, String subject) {
        String safeBucket = sanitizeBucket(bucket);
        String normalizedSubject = normalizeSubject(subject);
        return KEY_NAMESPACE + safeBucket + ":" + sha256Hex(normalizedSubject);
    }

    static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 algorithm unavailable", ex);
        }
    }

    private static String sanitizeBucket(String bucket) {
        if (bucket == null || bucket.isBlank()) {
            return "default";
        }
        String normalized = bucket.strip().toLowerCase(Locale.ROOT);
        StringBuilder sb = new StringBuilder(normalized.length());
        for (int i = 0; i < normalized.length(); i++) {
            char c = normalized.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
                sb.append(c);
            } else {
                sb.append('_');
            }
        }
        return sb.isEmpty() ? "default" : sb.toString();
    }

    private static String normalizeSubject(String subject) {
        if (subject == null || subject.isBlank()) {
            return "unknown";
        }
        return subject.strip().toLowerCase(Locale.ROOT);
    }

    private record WindowEntry(long expiresAtMs, int count) {
    }
}
