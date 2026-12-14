package com.project.devsphere.operations.infrastructure.redis;

import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

import java.util.Objects;

/**
 * Actuator health indicator for Redis connectivity and fallback mode.
 *
 * <p>When {@code devsphere.redis.enabled=false}, the application runs cleanly using its in-memory
 * fallback caches and reports {@code UP} with {@code mode=in-memory-fallback}. When enabled, a
 * live {@code PING -> PONG} is required for {@code UP}.</p>
 */
@Component("redis")
public class RedisHealthIndicator implements HealthIndicator {

    private final RedisProperties properties;
    private final RedisRespClient redisClient;

    public RedisHealthIndicator(RedisProperties properties, RedisRespClient redisClient) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.redisClient = Objects.requireNonNull(redisClient, "redisClient must not be null");
    }

    @Override
    public Health health() {
        if (!properties.isEnabled()) {
            return Health.up()
                    .withDetail("mode", "in-memory-fallback")
                    .build();
        }
        if (redisClient.isCircuitOpen()) {
            return Health.down()
                    .withDetail("mode", "redis")
                    .withDetail("circuitState", "OPEN")
                    .build();
        }
        String pong = redisClient.ping();
        if ("PONG".equalsIgnoreCase(pong)) {
            return Health.up()
                    .withDetail("mode", "redis")
                    .withDetail("circuitState", redisClient.circuitState())
                    .build();
        }
        return Health.down()
                .withDetail("mode", "redis")
                .withDetail("circuitState", redisClient.circuitState())
                .build();
    }
}
