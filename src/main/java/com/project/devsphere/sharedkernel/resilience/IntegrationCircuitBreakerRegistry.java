package com.project.devsphere.sharedkernel.resilience;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * Registry of named {@link IntegrationCircuitBreaker} instances configured from {@link ResilienceProperties}.
 */
@Component
public class IntegrationCircuitBreakerRegistry {

    public static final String AI = "ai";
    public static final String GITHUB = "github";

    private final Map<String, IntegrationCircuitBreaker> breakers;

    @Autowired
    public IntegrationCircuitBreakerRegistry(ResilienceProperties properties) {
        this(properties, Clock.systemUTC());
    }

    public IntegrationCircuitBreakerRegistry(ResilienceProperties properties, Clock clock) {
        Objects.requireNonNull(properties, "properties must not be null");
        Objects.requireNonNull(clock, "clock must not be null");
        Map<String, IntegrationCircuitBreaker> created = new LinkedHashMap<>();
        created.put(AI, new IntegrationCircuitBreaker(AI, properties.getAi(), clock));
        created.put(GITHUB, new IntegrationCircuitBreaker(GITHUB, properties.getGithub(), clock));
        this.breakers = Map.copyOf(created);
    }

    public IntegrationCircuitBreaker get(String name) {
        String normalized = normalize(name);
        if (normalized == null) {
            return null;
        }
        return breakers.get(normalized);
    }

    public List<IntegrationCircuitBreaker.Snapshot> listSnapshots() {
        return List.of(
                breakers.get(AI).snapshot(),
                breakers.get(GITHUB).snapshot()
        );
    }

    public IntegrationCircuitBreaker.Snapshot reset(String name) {
        IntegrationCircuitBreaker breaker = get(name);
        if (breaker == null) {
            throw new IllegalArgumentException("Unknown integration circuit breaker: " + name);
        }
        breaker.reset();
        return breaker.snapshot();
    }

    public void addListener(IntegrationCircuitBreaker.CallListener listener) {
        if (listener == null) {
            return;
        }
        for (IntegrationCircuitBreaker breaker : breakers.values()) {
            breaker.addListener(listener);
        }
    }

    public static String normalize(String name) {
        if (name == null || name.isBlank()) {
            return null;
        }
        return name.strip().toLowerCase(Locale.ROOT);
    }
}
