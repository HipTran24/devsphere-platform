package com.project.devsphere.identity.application;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

@Component
public class LoginAttemptLimiter {

    private static final int MAX_ENTRIES = 10_000;
    private static final int MAX_ACCOUNT_ATTEMPTS = 8;
    private static final int MAX_PEER_ATTEMPTS = 80;
    private static final Duration WINDOW = Duration.ofMinutes(5);
    private static final String ACCOUNT_BUCKET = "login-acct";
    private static final String PEER_BUCKET = "login-peer";

    private final Clock clock;
    private final DistributedRateLimiter distributedRateLimiter;
    private final Map<String, Integer> accounts = new LinkedHashMap<>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Integer> eldest) {
            return size() > MAX_ENTRIES;
        }
    };
    private final Map<String, Integer> peers = new LinkedHashMap<>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Integer> eldest) {
            return size() > MAX_ENTRIES;
        }
    };
    private long currentWindowStart = Long.MIN_VALUE;

    public LoginAttemptLimiter() {
        this(Clock.systemUTC());
    }

    LoginAttemptLimiter(Clock clock) {
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.distributedRateLimiter = null;
    }

    @Autowired
    public LoginAttemptLimiter(ObjectProvider<DistributedRateLimiter> distributedRateLimiterProvider) {
        this(distributedRateLimiterProvider, Clock.systemUTC());
    }

    public LoginAttemptLimiter(
            ObjectProvider<DistributedRateLimiter> distributedRateLimiterProvider,
            Clock clock) {
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.distributedRateLimiter = distributedRateLimiterProvider != null
                ? distributedRateLimiterProvider.getIfAvailable()
                : null;
    }

    public Duration retryAfter(String email, String peer) {
        String normalizedEmail = email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
        String normalizedPeer = (peer == null || peer.isBlank()) ? "unknown" : peer.strip().toLowerCase(Locale.ROOT);

        if (distributedRateLimiter != null) {
            Duration accountWait = distributedRateLimiter.retryAfter(
                    ACCOUNT_BUCKET, normalizedEmail, MAX_ACCOUNT_ATTEMPTS, WINDOW);
            if (!accountWait.isZero()) {
                return accountWait;
            }
            return distributedRateLimiter.retryAfter(
                    PEER_BUCKET, normalizedPeer, MAX_PEER_ATTEMPTS, WINDOW);
        }

        return retryAfterLocal(normalizedEmail, normalizedPeer);
    }

    private synchronized Duration retryAfterLocal(String email, String peer) {
        Instant now = clock.instant();
        long windowStart = Math.floorDiv(now.getEpochSecond(), 300) * 300;
        if (windowStart != currentWindowStart) {
            currentWindowStart = windowStart;
            accounts.clear();
            peers.clear();
        }

        Duration remaining = Duration.between(now, Instant.ofEpochSecond(windowStart + 300));

        int accountCount = accounts.getOrDefault(email, 0);
        int peerCount = peers.getOrDefault(peer, 0);
        if (accountCount >= MAX_ACCOUNT_ATTEMPTS || peerCount >= MAX_PEER_ATTEMPTS) {
            return remaining;
        }

        accounts.put(email, accountCount + 1);
        peers.put(peer, peerCount + 1);
        return Duration.ZERO;
    }
}
