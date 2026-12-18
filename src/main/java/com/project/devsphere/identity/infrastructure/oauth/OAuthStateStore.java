package com.project.devsphere.identity.infrastructure.oauth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Single-use PKCE and state store for OAuth2 handshakes.
 *
 * <p>Stores cryptographic state payloads in {@link RedisRespClient} under
 * {@code devsphere:oauth:state:<sha256>} with a bounded LRU+TTL in-memory fallback
 * (max 4,096 entries) when Redis is disabled or fails open.</p>
 */
@Component
public class OAuthStateStore {

    public static final int MAX_LOCAL_ENTRIES = 4096;
    private static final String KEY_NAMESPACE = "devsphere:oauth:state:";
    private static final int TOKEN_BYTES = 32;

    private final RedisRespClient redisClient;
    private final OAuthProperties properties;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();

    private final Map<String, StoredState> localStates = new LinkedHashMap<>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, StoredState> eldest) {
            return size() > MAX_LOCAL_ENTRIES;
        }
    };

    public enum Purpose {
        GOOGLE_LOGIN,
        GITHUB_LINK
    }

    public record IssuedState(
            String state,
            String codeVerifier,
            String codeChallenge,
            Instant expiresAt,
            long expiresInSeconds) {

        @Override
        public String toString() {
            return "IssuedState[state=[REDACTED], codeVerifier=[REDACTED], expiresAt=" + expiresAt
                    + ", expiresInSeconds=" + expiresInSeconds + "]";
        }
    }

    public record StatePayload(
            Purpose purpose,
            UUID actorUserId,
            UUID sessionId,
            String codeVerifier,
            Instant expiresAt) {

        @Override
        public String toString() {
            return "StatePayload[purpose=" + purpose + ", actorUserId=" + actorUserId
                    + ", codeVerifier=[REDACTED], expiresAt=" + expiresAt + "]";
        }
    }

    private record StoredState(
            String purpose,
            String actorUserId,
            UUID sessionId,
            String codeVerifier,
            long expiresAtEpochMs) {
    }

    @Autowired
    public OAuthStateStore(
            ObjectProvider<RedisRespClient> redisClientProvider,
            OAuthProperties properties,
            @Autowired(required = false) ObjectMapper objectMapper) {
        this(redisClientProvider != null ? redisClientProvider.getIfAvailable() : null,
                properties,
                objectMapper,
                Clock.systemUTC());
    }

    public OAuthStateStore(
            RedisRespClient redisClient,
            OAuthProperties properties,
            ObjectMapper objectMapper,
            Clock clock) {
        this.redisClient = redisClient;
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper().findAndRegisterModules();
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    public IssuedState issue(Purpose purpose, UUID actorUserId) {
        return issue(purpose, actorUserId, null);
    }

    public IssuedState issue(Purpose purpose, UUID actorUserId, UUID sessionId) {
        Objects.requireNonNull(purpose, "purpose must not be null");
        if (purpose == Purpose.GITHUB_LINK && (actorUserId == null || sessionId == null)) {
            throw new IllegalArgumentException("A user and session are required for GITHUB_LINK");
        }

        String rawState = randomUrlToken();
        String codeVerifier = randomUrlToken();
        String codeChallenge = s256Challenge(codeVerifier);

        long ttlSeconds = Math.max(30L, properties.getStateTtlSeconds());
        long ttlMs = ttlSeconds * 1000L;
        Instant now = clock.instant();
        Instant expiresAt = now.plusSeconds(ttlSeconds);

        String key = buildRedisKey(rawState);
        StoredState stored = new StoredState(
                purpose.name(),
                actorUserId != null ? actorUserId.toString() : null,
                sessionId,
                codeVerifier,
                expiresAt.toEpochMilli()
        );

        boolean storedInRedis = false;
        if (redisClient != null && redisClient.isEnabled() && !redisClient.isCircuitOpen()) {
            try {
                String json = objectMapper.writeValueAsString(stored);
                storedInRedis = redisClient.set(key, json, ttlMs);
            } catch (Exception ignored) {
                storedInRedis = false;
            }
        }

        if (!storedInRedis) {
            synchronized (localStates) {
                purgeExpiredLocked(now.toEpochMilli());
                localStates.put(key, stored);
            }
        }

        return new IssuedState(rawState, codeVerifier, codeChallenge, expiresAt, ttlSeconds);
    }

    public Optional<StatePayload> consume(String rawState, Purpose expectedPurpose) {
        Objects.requireNonNull(expectedPurpose, "expectedPurpose must not be null");
        if (rawState == null || rawState.isBlank()) {
            return Optional.empty();
        }

        String key = buildRedisKey(rawState.strip());
        long nowMs = clock.millis();

        if (redisClient != null && redisClient.isEnabled() && !redisClient.isCircuitOpen()) {
            RedisRespClient.OpResult<String> result = redisClient.getWithStatus(key);
            if (result.status() == RedisRespClient.OpStatus.HIT && result.value() != null) {
                long deleted = redisClient.del(key);
                if (deleted <= 0L) {
                    return Optional.empty();
                }
                return parseAndValidate(result.value(), expectedPurpose, nowMs);
            }
        }

        StoredState local;
        synchronized (localStates) {
            local = localStates.remove(key);
            purgeExpiredLocked(nowMs);
        }
        if (local == null) {
            return Optional.empty();
        }
        return validate(local, expectedPurpose, nowMs);
    }

    private Optional<StatePayload> parseAndValidate(String json, Purpose expectedPurpose, long nowMs) {
        try {
            StoredState stored = objectMapper.readValue(json, StoredState.class);
            return validate(stored, expectedPurpose, nowMs);
        } catch (Exception ex) {
            return Optional.empty();
        }
    }

    private Optional<StatePayload> validate(StoredState stored, Purpose expectedPurpose, long nowMs) {
        if (stored == null || stored.purpose() == null || stored.codeVerifier() == null || stored.codeVerifier().isBlank()) {
            return Optional.empty();
        }
        if (nowMs >= stored.expiresAtEpochMs()) {
            return Optional.empty();
        }
        Purpose actualPurpose;
        try {
            actualPurpose = Purpose.valueOf(stored.purpose());
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
        if (actualPurpose != expectedPurpose) {
            return Optional.empty();
        }
        UUID actorUserId = null;
        if (stored.actorUserId() != null && !stored.actorUserId().isBlank()) {
            try {
                actorUserId = UUID.fromString(stored.actorUserId());
            } catch (IllegalArgumentException ex) {
                return Optional.empty();
            }
        }
        if (expectedPurpose == Purpose.GITHUB_LINK && (actorUserId == null || stored.sessionId() == null)) {
            return Optional.empty();
        }
        return Optional.of(new StatePayload(
                actualPurpose,
                actorUserId,
                stored.sessionId(),
                stored.codeVerifier(),
                Instant.ofEpochMilli(stored.expiresAtEpochMs())
        ));
    }

    private void purgeExpiredLocked(long nowMs) {
        localStates.entrySet().removeIf(entry -> nowMs >= entry.getValue().expiresAtEpochMs());
    }

    private String randomUrlToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String s256Challenge(String codeVerifier) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(codeVerifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 algorithm unavailable", ex);
        }
    }

    static String buildRedisKey(String rawState) {
        return KEY_NAMESPACE + sha256Hex(rawState);
    }

    private static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 algorithm unavailable", ex);
        }
    }
}
