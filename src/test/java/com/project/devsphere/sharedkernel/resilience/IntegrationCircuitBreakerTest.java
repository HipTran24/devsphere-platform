package com.project.devsphere.sharedkernel.resilience;

import com.project.devsphere.ai.application.AiEndpointValidator;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.AiProperties;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient;
import com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException;
import com.project.devsphere.gitintegration.infrastructure.GitHubAppJwtSigner;
import com.project.devsphere.gitintegration.infrastructure.GitHubAppProperties;
import com.project.devsphere.gitintegration.infrastructure.GitHubInstallationTokenService;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class IntegrationCircuitBreakerTest {

    @Test
    void transitionsClosedOpenHalfOpenClosedWithMutableClockAndListener() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-09T10:00:00Z"));
        ResilienceProperties.Policy policy = new ResilienceProperties.Policy(true, 3, 10_000L, 4);
        IntegrationCircuitBreaker breaker = new IntegrationCircuitBreaker("ai", policy, clock);
        List<String> events = new CopyOnWriteArrayList<>();
        breaker.addListener((integration, outcome, durationNanos) ->
                events.add(integration + ":" + outcome));

        // Neutral completion does not increment consecutiveFailures
        var pNeutral = breaker.tryAcquire();
        assertThat(pNeutral.isAllowed()).isTrue();
        breaker.recordNeutral(pNeutral, 100L);
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);
        assertThat(breaker.snapshot().consecutiveFailures()).isZero();

        // 2 failures keep circuit CLOSED
        for (int i = 0; i < 2; i++) {
            var permit = breaker.tryAcquire();
            assertThat(permit.isAllowed()).isTrue();
            breaker.recordFailure(permit, 200L);
        }
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);
        assertThat(breaker.snapshot().consecutiveFailures()).isEqualTo(2);

        // Success resets consecutiveFailures
        var pSuccess = breaker.tryAcquire();
        breaker.recordSuccess(pSuccess, 150L);
        assertThat(breaker.snapshot().consecutiveFailures()).isZero();

        // 3 consecutive failures trip CLOSED -> OPEN
        for (int i = 0; i < 3; i++) {
            var permit = breaker.tryAcquire();
            assertThat(permit.isAllowed()).isTrue();
            breaker.recordFailure(permit, 300L);
        }
        IntegrationCircuitBreaker.Snapshot openSnap = breaker.snapshot();
        assertThat(openSnap.state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);
        assertThat(openSnap.stateCode()).isEqualTo(2);
        assertThat(openSnap.openedAt()).isEqualTo(clock.instant());

        // Before cooldown elapses, calls fail fast with SHORT_CIRCUITED
        clock.advance(Duration.ofSeconds(9));
        var shortCircuited = breaker.tryAcquire();
        assertThat(shortCircuited.outcome()).isEqualTo(IntegrationCircuitBreaker.AcquireOutcome.SHORT_CIRCUITED);
        assertThat(breaker.snapshot().totalShortCircuited()).isEqualTo(1L);

        // After cooldown elapses, first caller enters HALF_OPEN as single probe
        clock.advance(Duration.ofSeconds(1));
        var probe = breaker.tryAcquire();
        assertThat(probe.isAllowed()).isTrue();
        assertThat(probe.isProbe()).isTrue();
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.HALF_OPEN);
        assertThat(breaker.snapshot().stateCode()).isEqualTo(1);

        // Concurrent caller while probe is in flight fails fast (no thundering herd)
        var concurrent = breaker.tryAcquire();
        assertThat(concurrent.outcome()).isEqualTo(IntegrationCircuitBreaker.AcquireOutcome.SHORT_CIRCUITED);
        assertThat(breaker.snapshot().totalShortCircuited()).isEqualTo(2L);

        // Probe failure re-opens circuit
        breaker.recordFailure(probe, 400L);
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);

        // Advance cooldown again, probe succeeds -> HALF_OPEN -> CLOSED
        clock.advance(Duration.ofSeconds(10));
        var probe2 = breaker.tryAcquire();
        assertThat(probe2.isAllowed()).isTrue();
        assertThat(probe2.isProbe()).isTrue();
        breaker.recordSuccess(probe2, 250L);

        IntegrationCircuitBreaker.Snapshot closedSnap = breaker.snapshot();
        assertThat(closedSnap.state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);
        assertThat(closedSnap.stateCode()).isEqualTo(0);
        assertThat(closedSnap.consecutiveFailures()).isZero();
        assertThat(closedSnap.openedAt()).isNull();
        assertThat(closedSnap.activeCalls()).isZero();
        assertThat(events).contains("ai:neutral", "ai:failure", "ai:success", "ai:short_circuited");
    }

    @Test
    void enforcesBulkheadConcurrencyLimitAndReleasesOnCompletionOrReset() throws Exception {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-09T10:00:00Z"));
        IntegrationCircuitBreaker breaker = new IntegrationCircuitBreaker(
                "github", new ResilienceProperties.Policy(true, 5, 30_000L, 2), clock);

        var p1 = breaker.tryAcquire();
        var p2 = breaker.tryAcquire();
        assertThat(p1.isAllowed()).isTrue();
        assertThat(p2.isAllowed()).isTrue();
        assertThat(breaker.snapshot().activeCalls()).isEqualTo(2);

        // 3rd concurrent caller hits bulkhead limit
        var p3 = breaker.tryAcquire();
        assertThat(p3.outcome()).isEqualTo(IntegrationCircuitBreaker.AcquireOutcome.BULKHEAD_REJECTED);
        assertThat(breaker.snapshot().totalBulkheadRejected()).isEqualTo(1L);

        // Idempotent release even if recordNeutral is called twice
        breaker.recordSuccess(p1, 10L);
        breaker.recordNeutral(p1, 10L);
        assertThat(breaker.snapshot().activeCalls()).isEqualTo(1);

        var p4 = breaker.tryAcquire();
        assertThat(p4.isAllowed()).isTrue();
        breaker.recordNeutral(p2, 10L);
        breaker.recordNeutral(p4, 10L);
        assertThat(breaker.snapshot().activeCalls()).isZero();

        // Trip and verify reset() restores CLOSED state
        for (int i = 0; i < 5; i++) {
            var permit = breaker.tryAcquire();
            breaker.recordFailure(permit, 10L);
        }
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);
        breaker.reset();
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);
        assertThat(breaker.snapshot().consecutiveFailures()).isZero();
        assertThat(breaker.snapshot().openedAt()).isNull();
    }

    @Test
    void halfOpenSingleProbeGateBlocksConcurrentThreadsAndReleasesOnNeutralCompletion() throws Exception {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-09T10:00:00Z"));
        IntegrationCircuitBreaker breaker = new IntegrationCircuitBreaker(
                "ai", new ResilienceProperties.Policy(true, 1, 5_000L, 4), clock);

        var trip = breaker.tryAcquire();
        breaker.recordFailure(trip, 10L);
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);

        clock.advance(Duration.ofSeconds(6));
        CountDownLatch probeAcquired = new CountDownLatch(1);
        CountDownLatch releaseProbe = new CountDownLatch(1);

        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<IntegrationCircuitBreaker.AcquireOutcome> probeFuture = pool.submit(() -> {
                var p = breaker.tryAcquire();
                probeAcquired.countDown();
                releaseProbe.await(5, TimeUnit.SECONDS);
                breaker.recordNeutral(p, 50L);
                return p.outcome();
            });
            assertThat(probeAcquired.await(5, TimeUnit.SECONDS)).isTrue();

            Future<IntegrationCircuitBreaker.AcquireOutcome> rivalFuture = pool.submit(() -> breaker.tryAcquire().outcome());
            assertThat(rivalFuture.get(5, TimeUnit.SECONDS)).isEqualTo(IntegrationCircuitBreaker.AcquireOutcome.SHORT_CIRCUITED);

            releaseProbe.countDown();
            assertThat(probeFuture.get(5, TimeUnit.SECONDS)).isEqualTo(IntegrationCircuitBreaker.AcquireOutcome.ALLOWED);
        }

        // Neutral probe completion released the single-probe gate cleanly so a new probe can proceed
        var nextProbe = breaker.tryAcquire();
        assertThat(nextProbe.isAllowed()).isTrue();
        assertThat(nextProbe.isProbe()).isTrue();
        breaker.recordSuccess(nextProbe, 10L);
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);
    }

    @Test
    void openAiClientTripsOn500And429ButIgnores400AndSsrfValidationErrors() throws Exception {
        AtomicInteger status = new AtomicInteger(400);
        AtomicInteger serverCalls = new AtomicInteger(0);
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        try {
            server.createContext("/v1/chat/completions", exchange -> {
                serverCalls.incrementAndGet();
                byte[] bytes = "{\"choices\":[{\"message\":{\"content\":\"{\\\"ok\\\":true}\"}}]}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(status.get(), bytes.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(bytes);
                }
            });
            server.start();
            int port = server.getAddress().getPort();

            ResilienceProperties resProps = new ResilienceProperties();
            resProps.setAi(new ResilienceProperties.Policy(true, 2, 30_000L, 4));
            MutableClock clock = new MutableClock(Instant.parse("2026-12-09T10:00:00Z"));
            IntegrationCircuitBreakerRegistry registry = new IntegrationCircuitBreakerRegistry(resProps, clock);

            AiProperties aiProps = new AiProperties();
            aiProps.setAllowLoopbackSelfHost(true);
            aiProps.setConnectTimeoutMs(2000);
            aiProps.setRequestTimeoutMs(2000);
            OpenAiCompatibleClient client = new OpenAiCompatibleClient(aiProps, new AiEndpointValidator(aiProps), null, registry);

            // SSRF error does NOT touch circuit breaker
            assertThatThrownBy(() -> client.chatCompletion(new OpenAiCompatibleClient.CompletionRequest(
                    AiProviderType.VLLM_SELF_HOST, "http://169.254.169.254", "m", null,
                    List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "hi")), 0.1d)))
                    .isInstanceOf(AiException.class);
            assertThat(registry.get("ai").snapshot().totalFailures()).isZero();

            // 400/404 are neutral, do NOT trip breaker
            for (int code : List.of(400, 404)) {
                status.set(code);
                assertThatThrownBy(() -> client.chatCompletion(new OpenAiCompatibleClient.CompletionRequest(
                        AiProviderType.VLLM_SELF_HOST, "http://127.0.0.1:" + port, "m", null,
                        List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "hi")), 0.1d)))
                        .isInstanceOf(AiException.class);
            }
            assertThat(registry.get("ai").snapshot().consecutiveFailures()).isZero();
            assertThat(registry.get("ai").snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.CLOSED);

            // 429 and 500 trip the breaker (threshold = 2)
            status.set(429);
            assertThatThrownBy(() -> client.chatCompletion(new OpenAiCompatibleClient.CompletionRequest(
                    AiProviderType.VLLM_SELF_HOST, "http://127.0.0.1:" + port, "m", null,
                    List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "hi")), 0.1d)))
                    .isInstanceOf(AiException.class);
            status.set(500);
            assertThatThrownBy(() -> client.chatCompletion(new OpenAiCompatibleClient.CompletionRequest(
                    AiProviderType.VLLM_SELF_HOST, "http://127.0.0.1:" + port, "m", null,
                    List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "hi")), 0.1d)))
                    .isInstanceOf(AiException.class);
            assertThat(registry.get("ai").snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);

            int callsBeforeOpen = serverCalls.get();
            assertThatThrownBy(() -> client.chatCompletion(new OpenAiCompatibleClient.CompletionRequest(
                    AiProviderType.VLLM_SELF_HOST, "http://127.0.0.1:" + port, "m", null,
                    List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "hi")), 0.1d)))
                    .isInstanceOf(AiException.class)
                    .hasMessageContaining("circuit breaker is OPEN");
            assertThat(serverCalls.get()).isEqualTo(callsBeforeOpen);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void githubClientsShareBreakerSafelyOn401RefreshAndTripOnlyOnOutageOrRateLimit() throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
        gen.initialize(2048);
        KeyPair kp = gen.generateKeyPair();
        String pem = "-----BEGIN PRIVATE KEY-----\n"
                + Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(kp.getPrivate().getEncoded())
                + "\n-----END PRIVATE KEY-----";

        AtomicInteger prCalls = new AtomicInteger(0);
        AtomicInteger prStatus = new AtomicInteger(401);
        AtomicReference<String> rateLimitRemaining = new AtomicReference<>("4999");

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        try {
            server.createContext("/app/installations/", exchange -> {
                byte[] bytes = "{\"token\":\"ghs_tok\",\"expires_at\":\"2099-01-01T00:00:00Z\"}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(201, bytes.length);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(bytes);
                }
            });
            server.createContext("/repos/", exchange -> {
                int call = prCalls.incrementAndGet();
                int st = (prStatus.get() == 401 && call > 1) ? 200 : prStatus.get();
                if (rateLimitRemaining.get() != null) {
                    exchange.getResponseHeaders().add("X-RateLimit-Remaining", rateLimitRemaining.get());
                }
                byte[] bytes = (st == 200 ? "[{\"number\":1}]" : "{\"message\":\"err\"}").getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(st, bytes.length);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(bytes);
                }
            });
            server.start();

            MutableClock clock = new MutableClock(Instant.parse("2026-12-09T10:00:00Z"));
            ResilienceProperties resProps = new ResilienceProperties();
            resProps.setGithub(new ResilienceProperties.Policy(true, 2, 30_000L, 1));
            IntegrationCircuitBreakerRegistry registry = new IntegrationCircuitBreakerRegistry(resProps, clock);

            GitHubAppProperties ghProps = new GitHubAppProperties();
            ghProps.setEnabled(true);
            ghProps.setAppId("123");
            ghProps.setPrivateKeyPem(pem);
            ghProps.setApiBaseUrl("http://127.0.0.1:" + server.getAddress().getPort());
            ghProps.setAllowLoopbackApi(true);

            GitHubAppJwtSigner signer = new GitHubAppJwtSigner(ghProps, clock);
            GitHubInstallationTokenService tokenService = new GitHubInstallationTokenService(
                    ghProps, signer, null, clock, null, registry);
            GitHubRestClient restClient = new GitHubRestClient(ghProps, tokenService, null, clock, null, registry);

            // 401 -> token refresh -> 200 must succeed even with maxConcurrentCalls = 1 (no self-blocking)
            assertThat(restClient.listPullRequests(1L, "acme", "app")).hasSize(1);
            assertThat(registry.get("github").snapshot().consecutiveFailures()).isZero();
            assertThat(registry.get("github").snapshot().activeCalls()).isZero();

            // Non-rate-limited 403 does not trip breaker
            prStatus.set(403);
            assertThatThrownBy(() -> restClient.listPullRequests(1L, "acme", "app"))
                    .isInstanceOf(GitHubApiUnavailableException.class);
            assertThat(registry.get("github").snapshot().consecutiveFailures()).isZero();

            // Rate-limited 403 + 502 trip breaker (threshold = 2)
            rateLimitRemaining.set("0");
            assertThatThrownBy(() -> restClient.listPullRequests(1L, "acme", "app"))
                    .isInstanceOf(GitHubApiUnavailableException.class);
            prStatus.set(502);
            rateLimitRemaining.set("10");
            assertThatThrownBy(() -> restClient.listPullRequests(1L, "acme", "app"))
                    .isInstanceOf(GitHubApiUnavailableException.class);
            assertThat(registry.get("github").snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);

            int callsBeforeOpen = prCalls.get();
            assertThatThrownBy(() -> restClient.listPullRequests(1L, "acme", "app"))
                    .isInstanceOf(GitHubApiUnavailableException.class)
                    .hasMessageContaining("circuit breaker is OPEN");
            assertThat(prCalls.get()).isEqualTo(callsBeforeOpen);
        } finally {
            server.stop(0);
        }
    }

    static final class MutableClock extends Clock {
        private Instant instant;

        MutableClock(Instant initial) {
            this.instant = initial;
        }

        void advance(Duration duration) {
            this.instant = this.instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
