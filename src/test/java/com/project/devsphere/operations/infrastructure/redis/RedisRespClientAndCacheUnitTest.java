package com.project.devsphere.operations.infrastructure.redis;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.monitoring.application.CpmAnalyzer;
import com.project.devsphere.operations.infrastructure.cache.DevSphereCacheManager;
import com.project.devsphere.operations.infrastructure.cache.PostCommitCacheEvictor;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.health.contributor.Status;
import org.springframework.cache.Cache;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RedisRespClientAndCacheUnitTest {

    private static final String TEST_AUTH_TOKEN = "local-test-auth-token";

    private EmbeddedResp2RedisServer server;
    private RedisRespClient client;

    @AfterEach
    void tearDown() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
        if (client != null) {
            client.close();
        }
        if (server != null) {
            server.stop();
        }
    }

    private static RedisProperties props(int port, boolean enabled, String password) {
        RedisProperties p = new RedisProperties();
        p.setEnabled(enabled);
        p.setHost("127.0.0.1");
        p.setPort(port);
        p.setPassword(password);
        p.setConnectTimeoutMs(500);
        p.setReadTimeoutMs(500);
        p.setKeyPrefix("devsphere:");
        p.setCircuitBreakerCooldownMs(10_000L);
        p.setMaxPoolSize(4);
        return p;
    }

    @Test
    void propertiesToStringRedactsPassword() {
        RedisProperties p = props(6379, true, TEST_AUTH_TOKEN);
        p.setUsername("cache-user");
        assertThat(p.toString())
                .doesNotContain(TEST_AUTH_TOKEN)
                .contains("passwordConfigured=true")
                .contains("usernameConfigured=true");
    }

    @Test
    void resp2CommandsRoundTripAndExpire() throws Exception {
        server = new EmbeddedResp2RedisServer("default", TEST_AUTH_TOKEN);
        server.start();

        RedisProperties p = props(server.getPort(), true, TEST_AUTH_TOKEN);
        p.setUsername("default");
        client = new RedisRespClient(p);

        assertThat(client.ping()).isEqualTo("PONG");
        assertThat(client.set("greeting", "xin chao DevSphere", 0)).isTrue();
        assertThat(client.get("greeting")).isEqualTo("xin chao DevSphere");
        assertThat(server.getRaw("devsphere:greeting")).isEqualTo("xin chao DevSphere");
        assertThat(client.pttl("greeting")).isEqualTo(-1L);

        assertThat(client.pexpire("greeting", 500)).isTrue();
        assertThat(client.pttl("greeting")).isBetween(1L, 500L);

        assertThat(client.incr("counter")).isEqualTo(1L);
        assertThat(client.incr("counter")).isEqualTo(2L);
        assertThat(client.del("counter", "missing")).isEqualTo(1L);
        assertThat(client.get("counter")).isNull();
        assertThat(client.pttl("counter")).isEqualTo(-2L);

        assertThat(client.set("ephemeral", "v", 120)).isTrue();
        assertThat(client.get("ephemeral")).isEqualTo("v");
        Thread.sleep(180);
        assertThat(client.get("ephemeral")).isNull();
    }

    @Test
    void concurrentPoolOperationsAreThreadSafe() throws Exception {
        server = new EmbeddedResp2RedisServer(TEST_AUTH_TOKEN);
        server.start();
        RedisProperties p = props(server.getPort(), true, TEST_AUTH_TOKEN);
        p.setMaxPoolSize(3);
        client = new RedisRespClient(p);

        try (var pool = Executors.newFixedThreadPool(8)) {
            List<Callable<Long>> tasks = new ArrayList<>();
            for (int i = 0; i < 24; i++) {
                tasks.add(() -> client.incr("concurrent-seq"));
            }
            List<Future<Long>> results = pool.invokeAll(tasks);
            List<Long> values = new ArrayList<>();
            for (Future<Long> f : results) {
                values.add(f.get());
            }
            assertThat(values).doesNotContainNull();
            assertThat(client.get("concurrent-seq")).isEqualTo("24");
            assertThat(client.idlePoolSize()).isLessThanOrEqualTo(3);
        }
    }

    @Test
    void circuitBreakerOpensOnIoFailureFailsOpenAndRecoversAfterCooldown() throws Exception {
        server = new EmbeddedResp2RedisServer(TEST_AUTH_TOKEN);
        server.start();
        MutableClock clock = new MutableClock(Instant.parse("2026-12-08T00:00:00Z"));
        RedisProperties p = props(server.getPort(), true, TEST_AUTH_TOKEN);
        p.setCircuitBreakerCooldownMs(5_000L);
        client = new RedisRespClient(p, clock);
        RedisHealthIndicator health = new RedisHealthIndicator(p, client);

        assertThat(health.health().getStatus()).isEqualTo(Status.UP);
        assertThat(health.health().getDetails()).containsEntry("mode", "redis");

        server.stop();

        assertThat(client.get("any-key")).isNull();
        assertThat(client.isCircuitOpen()).isTrue();
        assertThat(client.set("any-key", "val", 1000)).isFalse();
        assertThat(health.health().getStatus()).isEqualTo(Status.DOWN);
        assertThat(health.health().getDetails()).containsEntry("circuitState", "OPEN");

        // Cooldown expires and server restarts -> circuit half-opens and closes on success
        clock.advanceMillis(6_000L);
        server.start();
        assertThat(client.ping()).isEqualTo("PONG");
        assertThat(client.isCircuitOpen()).isFalse();
        assertThat(health.health().getStatus()).isEqualTo(Status.UP);
    }

    @Test
    void disabledRedisReportsUpInMemoryFallbackMode() {
        RedisProperties p = props(6379, false, "");
        client = new RedisRespClient(p);
        RedisHealthIndicator health = new RedisHealthIndicator(p, client);

        var h = health.health();
        assertThat(h.getStatus()).isEqualTo(Status.UP);
        assertThat(h.getDetails()).containsEntry("mode", "in-memory-fallback");
        assertThat(client.circuitState()).isEqualTo("DISABLED");
    }

    @Test
    void cacheManagerEnforcesBoundedLruAndTtlAndRecordsMetrics() {
        RedisProperties p = props(6379, false, "");
        client = new RedisRespClient(p);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        MutableClock clock = new MutableClock(Instant.parse("2026-12-08T00:00:00Z"));
        DevSphereCacheManager cacheManager = new DevSphereCacheManager(client, registry, clock, 2);

        assertThat(cacheManager.getCacheNames()).containsExactlyInAnyOrder(
                "control-tower-cpm", "project-summary", "workspace-ai-config");
        assertThat(cacheManager.getCache("unknown")).isNull();

        Cache cpm = cacheManager.getCache("control-tower-cpm");
        assertThat(cpm).isNotNull();
        assertThat(cpm.get("k1", String.class)).isNull(); // miss

        cpm.put("k1", "v1");
        cpm.put("k2", "v2");
        assertThat(cpm.get("k1", String.class)).isEqualTo("v1"); // hit & refreshes k1 recency
        cpm.put("k3", "v3"); // evicts k2 (LRU)
        assertThat(cpm.get("k2", String.class)).isNull(); // miss
        assertThat(cpm.get("k3", String.class)).isEqualTo("v3"); // hit

        clock.advanceMillis(31_000L);
        assertThat(cpm.get("k1", String.class)).isNull(); // TTL expired

        assertThat(registry.get(OperationsMetrics.CACHE_REQUESTS)
                .tags("cache", "control-tower-cpm", "outcome", "hit").counter().count()).isEqualTo(2.0);
        assertThat(registry.get(OperationsMetrics.CACHE_REQUESTS)
                .tags("cache", "control-tower-cpm", "outcome", "miss").counter().count()).isEqualTo(3.0);
    }

    @Test
    void cpmAnalysisResultRoundTripsViaRedisJsonWithImmutableCollections() throws Exception {
        server = new EmbeddedResp2RedisServer(TEST_AUTH_TOKEN);
        server.start();
        RedisProperties p = props(server.getPort(), true, TEST_AUTH_TOKEN);
        client = new RedisRespClient(p);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        DevSphereCacheManager cacheManager = new DevSphereCacheManager(client, registry);

        UUID projectId = UUID.randomUUID();
        UUID tA = UUID.randomUUID();
        UUID tB = UUID.randomUUID();
        CpmAnalyzer analyzer = new CpmAnalyzer(null);
        CpmAnalyzer.CpmAnalysisResult original = analyzer.analyze(
                projectId,
                List.of(
                        new CpmAnalyzer.CpmTask(tA, "T-1", "Task A", "TO_DO", false, 60),
                        new CpmAnalyzer.CpmTask(tB, "T-2", "Task B", "IN_PROGRESS", false, 120)
                ),
                List.of(new CpmAnalyzer.CpmDependency(tA, tB, "FINISH_TO_START", 15))
        );

        Cache cache = cacheManager.getCache(DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM);
        cache.put(projectId, original);
        CpmAnalyzer.CpmAnalysisResult loaded = cache.get(projectId, CpmAnalyzer.CpmAnalysisResult.class);

        assertThat(loaded).isEqualTo(original);
        assertThat(loaded.calculateImpact(tA, 30)).isEqualTo(original.calculateImpact(tA, 30));
        assertThat(loaded.toGraphResponse()).isEqualTo(original.toGraphResponse());
        assertThatThrownBy(() -> loaded.nodes().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> loaded.nodeMap().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> loaded.outgoingEdges().get(tA).clear()).isInstanceOf(UnsupportedOperationException.class);

        // Verify raw JSON in Redis is readable by plain ObjectMapper
        String raw = server.getRaw("devsphere:control-tower-cpm:" + projectId);
        assertThat(raw).isNotBlank();
        assertThat(new ObjectMapper().findAndRegisterModules().readValue(raw, CpmAnalyzer.CpmAnalysisResult.class))
                .isEqualTo(original);
    }

    @Test
    void postCommitEvictorRespectsTransactionSyncCommitAndRollback() {
        RedisProperties p = props(6379, false, "");
        client = new RedisRespClient(p);
        DevSphereCacheManager cacheManager = new DevSphereCacheManager(client, new SimpleMeterRegistry());
        PostCommitCacheEvictor evictor = new PostCommitCacheEvictor(cacheManager);

        UUID projectId = UUID.randomUUID();
        UUID workspaceId = UUID.randomUUID();
        Cache cpm = cacheManager.getCache(DevSphereCacheManager.CACHE_CONTROL_TOWER_CPM);
        Cache summary = cacheManager.getCache(DevSphereCacheManager.CACHE_PROJECT_SUMMARY);
        Cache ai = cacheManager.getCache(DevSphereCacheManager.CACHE_WORKSPACE_AI_CONFIG);

        cpm.put(projectId, "cpm-data");
        summary.put(projectId, "summary-data");
        ai.put(workspaceId, "ai-data");

        // Rollback simulation: synchronization active, afterCommit NOT fired
        TransactionSynchronizationManager.initSynchronization();
        evictor.evictProjectCaches(projectId);
        assertThat(cpm.get(projectId, String.class)).isEqualTo("cpm-data");
        assertThat(summary.get(projectId, String.class)).isEqualTo("summary-data");
        for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
            sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
        }
        TransactionSynchronizationManager.clearSynchronization();
        assertThat(cpm.get(projectId, String.class)).isEqualTo("cpm-data");

        // Commit simulation: afterCommit fired
        TransactionSynchronizationManager.initSynchronization();
        evictor.evictProjectCaches(projectId);
        evictor.evictWorkspaceCaches(workspaceId);
        for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
            sync.afterCommit();
        }
        TransactionSynchronizationManager.clearSynchronization();
        assertThat(cpm.get(projectId, String.class)).isNull();
        assertThat(summary.get(projectId, String.class)).isNull();
        assertThat(ai.get(workspaceId, String.class)).isNull();
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advanceMillis(long millis) {
            this.now = this.now.plusMillis(millis);
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
