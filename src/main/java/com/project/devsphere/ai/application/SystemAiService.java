package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.DistributedRateLimiter;
import com.project.devsphere.identity.application.SessionService.Principal;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Manages Admin-configured System AI providers (including official, custom, and self-hosted LLMs)
 * and enforces per-user System AI token quotas (daily auto-resetting limit + 30-day total allowance).
 */
@Service
public class SystemAiService {

    public static final long DEFAULT_DAILY_LIMIT = 50_000L;
    public static final long DEFAULT_TOTAL_30D_LIMIT = 1_000_000L;
    public static final int DEFAULT_WINDOW_DAYS = 30;

    public record SystemProviderSummary(
            UUID id,
            String name,
            String provider,
            String baseUrl,
            String model,
            boolean enabled,
            boolean active,
            boolean apiKeyConfigured,
            Instant updatedAt
    ) {}

    public record StoredSystemProvider(
            UUID id,
            String name,
            AiProviderType provider,
            String baseUrl,
            String model,
            String encryptedCredential,
            boolean enabled,
            boolean active
    ) {}

    public record SystemProviderRequest(
            String name,
            String provider,
            String baseUrl,
            String model,
            String apiKey,
            Boolean activate
    ) {
        @Override
        public String toString() {
            return "SystemProviderRequest[name=" + name + ", provider=" + provider
                    + ", baseUrl=" + baseUrl + ", model=" + model
                    + ", activate=" + activate
                    + ", apiKeyConfigured=" + (apiKey != null && !apiKey.isBlank()) + "]";
        }
    }

    public record QuotaConfig(
            long dailyTokenLimit,
            long total30dTokenLimit,
            int windowDays
    ) {}

    public record AdminSystemAiView(
            List<SystemProviderSummary> providers,
            QuotaConfig quota,
            AiProviderPolicy.Policy policy
    ) {}

    public record PublicSystemAiSummary(boolean configured, boolean available) {}

    public record UserQuotaStatus(
            long dailyLimit,
            long dailyUsed,
            long dailyRemaining,
            Instant dailyResetsAt,
            long totalLimit,
            long totalUsed,
            long totalRemaining,
            int windowDays,
            Instant firstUsedAt,
            Instant expiresAt,
            boolean dailyExhausted,
            boolean totalExhausted,
            boolean expired,
            boolean usable
    ) {}

    public record AdminUserQuotaRow(
            UUID userId,
            String email,
            String displayName,
            long dailyUsed,
            long dailyLimit,
            long totalUsed,
            long totalLimit,
            long bonusTokens,
            Instant firstUsedAt,
            Instant expiresAt,
            int resetCount,
            boolean exhausted,
            boolean expired
    ) {}

    public record AdminUserQuotaPage(
            List<AdminUserQuotaRow> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {}

    private final JdbcTemplate jdbc;
    private final AiEndpointValidator endpoints;
    private final AiSecretCipher cipher;
    private final OpenAiCompatibleClient client;
    private final DistributedRateLimiter limiter;
    private final AiProviderPolicy policy;
    private final AccessPolicy access;
    private final TransactionTemplate tx;
    private volatile Clock clock = Clock.systemUTC();

    public SystemAiService(
            JdbcTemplate jdbc,
            AiEndpointValidator endpoints,
            AiSecretCipher cipher,
            OpenAiCompatibleClient client,
            DistributedRateLimiter limiter,
            AiProviderPolicy policy,
            AccessPolicy access,
            TransactionTemplate tx) {
        this.jdbc = Objects.requireNonNull(jdbc);
        this.endpoints = Objects.requireNonNull(endpoints);
        this.cipher = Objects.requireNonNull(cipher);
        this.client = Objects.requireNonNull(client);
        this.limiter = Objects.requireNonNull(limiter);
        this.policy = Objects.requireNonNull(policy);
        this.access = Objects.requireNonNull(access);
        this.tx = Objects.requireNonNull(tx);
    }

    /** Package-private hook for deterministic time-based quota tests. */
    void setClock(Clock clock) {
        this.clock = Objects.requireNonNull(clock);
    }

    public AdminSystemAiView adminView(Principal admin) {
        access.requireSystemAdmin(admin);
        return new AdminSystemAiView(listProvidersInternal(), getQuotaConfig(), policy.current());
    }

    public void testProvider(Principal admin, SystemProviderRequest input, UUID existingId) {
        access.requireSystemAdmin(admin);
        StoredSystemProvider existing = existingId != null ? findProviderById(existingId) : null;
        probeProvider(admin, input, existing);
    }

    public SystemProviderSummary createProvider(Principal admin, SystemProviderRequest input) {
        access.requireSystemAdmin(admin);
        ValidatedProvider validated = probeProvider(admin, input, null);
        return tx.execute(status -> {
            long existingCount = jdbc.queryForObject("SELECT count(*) FROM system_ai_providers", Long.class);
            boolean shouldActivate = input.activate() != null ? input.activate() : existingCount == 0;
            if (shouldActivate) {
                jdbc.update("UPDATE system_ai_providers SET is_active = false WHERE is_active = true");
            }
            UUID id = UUID.randomUUID();
            try {
                jdbc.update("""
                        INSERT INTO system_ai_providers (id, name, provider, base_url, model, encrypted_credential, enabled, is_active, updated_by)
                        VALUES (?, ?, ?, ?, ?, ?, true, ?, ?)
                        """, id, validated.name(), validated.provider().name(), validated.baseUrl(), validated.model(),
                        validated.encryptedCredential(), shouldActivate, admin.userId());
            } catch (DuplicateKeyException ex) {
                throw AiException.conflict("SYSTEM_AI_NAME_EXISTS", "A system AI provider with this name already exists.");
            }
            return toSummary(requireProviderById(id));
        });
    }

    public SystemProviderSummary updateProvider(Principal admin, UUID providerId, SystemProviderRequest input) {
        access.requireSystemAdmin(admin);
        StoredSystemProvider existing = requireProviderById(providerId);
        ValidatedProvider validated = probeProvider(admin, input, existing);
        return tx.execute(status -> {
            boolean activate = input.activate() != null ? input.activate() : existing.active();
            if (activate && !existing.active()) {
                jdbc.update("UPDATE system_ai_providers SET is_active = false WHERE is_active = true");
            }
            try {
                int updated = jdbc.update("""
                        UPDATE system_ai_providers
                        SET name = ?, provider = ?, base_url = ?, model = ?, encrypted_credential = ?,
                            is_active = ?, updated_by = ?, updated_at = now()
                        WHERE id = ?
                        """, validated.name(), validated.provider().name(), validated.baseUrl(), validated.model(),
                        validated.encryptedCredential(), activate, admin.userId(), providerId);
                if (updated == 0) {
                    throw AiException.notFound("System AI provider not found.");
                }
            } catch (DuplicateKeyException ex) {
                throw AiException.conflict("SYSTEM_AI_NAME_EXISTS", "A system AI provider with this name already exists.");
            }
            return toSummary(requireProviderById(providerId));
        });
    }

    public AdminSystemAiView activateProvider(Principal admin, UUID providerId) {
        access.requireSystemAdmin(admin);
        return tx.execute(status -> {
            requireProviderById(providerId);
            jdbc.update("UPDATE system_ai_providers SET is_active = false WHERE is_active = true");
            jdbc.update("UPDATE system_ai_providers SET is_active = true, enabled = true, updated_by = ?, updated_at = now() WHERE id = ?",
                    admin.userId(), providerId);
            return new AdminSystemAiView(listProvidersInternal(), getQuotaConfig(), policy.current());
        });
    }

    public AdminSystemAiView deactivateAll(Principal admin) {
        access.requireSystemAdmin(admin);
        tx.executeWithoutResult(status ->
                jdbc.update("UPDATE system_ai_providers SET is_active = false, updated_by = ?, updated_at = now() WHERE is_active = true",
                        admin.userId()));
        return new AdminSystemAiView(listProvidersInternal(), getQuotaConfig(), policy.current());
    }

    public void deleteProvider(Principal admin, UUID providerId) {
        access.requireSystemAdmin(admin);
        int deleted = jdbc.update("DELETE FROM system_ai_providers WHERE id = ?", providerId);
        if (deleted == 0) {
            throw AiException.notFound("System AI provider not found.");
        }
    }

    public QuotaConfig getQuotaConfig() {
        return jdbc.query("SELECT daily_token_limit, total_30d_token_limit, window_days FROM system_ai_quota_config WHERE singleton",
                (rs, row) -> new QuotaConfig(
                        rs.getLong("daily_token_limit"),
                        rs.getLong("total_30d_token_limit"),
                        rs.getInt("window_days")))
                .stream().findFirst()
                .orElse(new QuotaConfig(DEFAULT_DAILY_LIMIT, DEFAULT_TOTAL_30D_LIMIT, DEFAULT_WINDOW_DAYS));
    }

    public QuotaConfig updateQuotaConfig(Principal admin, QuotaConfig input) {
        access.requireSystemAdmin(admin);
        if (input == null || input.dailyTokenLimit() < 0 || input.total30dTokenLimit() < 0
                || input.windowDays() < 1 || input.windowDays() > 365) {
            throw AiException.invalidInput("Daily and 30-day token limits must be non-negative, and window days must be between 1 and 365.");
        }
        jdbc.update("""
                INSERT INTO system_ai_quota_config (singleton, daily_token_limit, total_30d_token_limit, window_days, updated_by, updated_at)
                VALUES (true, ?, ?, ?, ?, now())
                ON CONFLICT (singleton) DO UPDATE SET
                    daily_token_limit = excluded.daily_token_limit,
                    total_30d_token_limit = excluded.total_30d_token_limit,
                    window_days = excluded.window_days,
                    updated_by = excluded.updated_by,
                    updated_at = now()
                """, input.dailyTokenLimit(), input.total30dTokenLimit(), input.windowDays(), admin.userId());
        return getQuotaConfig();
    }

    public StoredSystemProvider activeProvider() {
        return jdbc.query("""
                SELECT id, name, provider, base_url, model, encrypted_credential, enabled, is_active
                FROM system_ai_providers
                WHERE is_active = true AND enabled = true
                LIMIT 1
                """, (rs, row) -> mapStored(rs)).stream().findFirst().orElse(null);
    }

    public PublicSystemAiSummary publicSummary() {
        StoredSystemProvider active = activeProvider();
        if (active == null) {
            return new PublicSystemAiSummary(false, false);
        }
        return new PublicSystemAiSummary(true, true);
    }

    public UserQuotaStatus getUserQuotaStatus(UUID userId) {
        QuotaConfig config = getQuotaConfig();
        Instant now = clock.instant();
        LocalDate todayUtc = now.atZone(ZoneOffset.UTC).toLocalDate();
        Instant nextReset = todayUtc.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant();

        QuotaRow row = jdbc.query("""
                SELECT first_used_at, expires_at, total_tokens_used, daily_date, daily_tokens_used, bonus_tokens, reset_count
                FROM user_system_ai_quotas
                WHERE user_id = ?
                """, (rs, r) -> new QuotaRow(
                toInstant(rs.getObject("first_used_at")),
                toInstant(rs.getObject("expires_at")),
                rs.getLong("total_tokens_used"),
                rs.getObject("daily_date", LocalDate.class),
                rs.getLong("daily_tokens_used"),
                rs.getLong("bonus_tokens"),
                rs.getInt("reset_count")
        ), userId).stream().findFirst().orElse(null);

        long dailyUsed = (row != null && row.dailyDate() != null && row.dailyDate().equals(todayUtc))
                ? row.dailyTokensUsed() : 0L;
        long totalUsed = row != null ? row.totalTokensUsed() : 0L;
        long bonus = row != null ? row.bonusTokens() : 0L;
        long totalLimit = safeAdd(config.total30dTokenLimit(), bonus);
        Instant firstUsedAt = row != null ? row.firstUsedAt() : null;
        Instant expiresAt = row != null ? row.expiresAt() : null;

        boolean expired = expiresAt != null && !now.isBefore(expiresAt);
        boolean totalExhausted = totalUsed >= totalLimit;
        boolean dailyExhausted = dailyUsed >= config.dailyTokenLimit();
        long dailyRemaining = Math.max(0L, config.dailyTokenLimit() - dailyUsed);
        long totalRemaining = Math.max(0L, totalLimit - totalUsed);
        boolean usable = !expired && !totalExhausted && !dailyExhausted;

        return new UserQuotaStatus(
                config.dailyTokenLimit(),
                dailyUsed,
                dailyRemaining,
                nextReset,
                totalLimit,
                totalUsed,
                totalRemaining,
                config.windowDays(),
                firstUsedAt,
                expiresAt,
                dailyExhausted,
                totalExhausted,
                expired,
                usable
        );
    }

    public void requireQuotaAvailable(UUID userId) {
        UserQuotaStatus status = getUserQuotaStatus(userId);
        if (status.expired()) {
            throw new AiException(HttpStatus.FORBIDDEN, "AI_SYSTEM_QUOTA_EXPIRED",
                    "Your 30-day System AI quota has expired. Switch to a personal AI key or contact an administrator.");
        }
        if (status.totalExhausted()) {
            throw new AiException(HttpStatus.FORBIDDEN, "AI_SYSTEM_TOTAL_QUOTA_EXCEEDED",
                    "Your 30-day System AI token quota is exhausted. Switch to a personal AI key or contact an administrator.");
        }
        if (status.dailyExhausted()) {
            throw new AiException(HttpStatus.TOO_MANY_REQUESTS, "AI_SYSTEM_DAILY_QUOTA_EXCEEDED",
                    "You have reached your daily System AI token limit. It resets tomorrow (UTC), or switch to a personal AI key.");
        }
    }

    public void recordUsage(UUID userId, long tokens) {
        if (userId == null) {
            return;
        }
        long delta = Math.max(0L, tokens);
        QuotaConfig config = getQuotaConfig();
        Instant now = clock.instant();
        LocalDate todayUtc = now.atZone(ZoneOffset.UTC).toLocalDate();
        Instant expiresIfFirst = now.plus(Duration.ofDays(config.windowDays()));

        tx.executeWithoutResult(status -> jdbc.update("""
                INSERT INTO user_system_ai_quotas (
                    user_id, first_used_at, expires_at, total_tokens_used, daily_date, daily_tokens_used, bonus_tokens, reset_count, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)
                ON CONFLICT (user_id) DO UPDATE SET
                    first_used_at = COALESCE(user_system_ai_quotas.first_used_at, excluded.first_used_at),
                    expires_at = COALESCE(user_system_ai_quotas.expires_at, excluded.expires_at),
                    total_tokens_used = user_system_ai_quotas.total_tokens_used + excluded.total_tokens_used,
                    daily_tokens_used = CASE
                        WHEN user_system_ai_quotas.daily_date = excluded.daily_date
                        THEN user_system_ai_quotas.daily_tokens_used + excluded.daily_tokens_used
                        ELSE excluded.daily_tokens_used
                    END,
                    daily_date = excluded.daily_date,
                    updated_at = excluded.updated_at
                """,
                userId,
                Timestamp.from(now),
                Timestamp.from(expiresIfFirst),
                delta,
                todayUtc,
                delta,
                Timestamp.from(now)
        ));
    }

    public AdminUserQuotaPage listUserQuotas(Principal admin, String query, int page, int size) {
        access.requireSystemAdmin(admin);
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));
        QuotaConfig config = getQuotaConfig();
        Instant now = clock.instant();
        LocalDate todayUtc = now.atZone(ZoneOffset.UTC).toLocalDate();

        List<Object> params = new ArrayList<>();
        String where = "";
        if (query != null && !query.isBlank()) {
            where = " WHERE (lower(u.email) LIKE ? OR lower(coalesce(u.display_name, '')) LIKE ?)";
            String pattern = "%" + query.trim().toLowerCase() + "%";
            params.add(pattern);
            params.add(pattern);
        }

        Long total = jdbc.queryForObject("""
                SELECT count(*)
                FROM users u
                LEFT JOIN user_system_ai_quotas q ON q.user_id = u.id
                """ + where, Long.class, params.toArray());
        long totalElements = total != null ? total : 0L;

        List<Object> pageParams = new ArrayList<>(params);
        pageParams.add(safeSize);
        pageParams.add((long) safePage * safeSize);

        List<AdminUserQuotaRow> rows = jdbc.query("""
                SELECT u.id AS user_id, u.email, u.display_name,
                       q.first_used_at, q.expires_at,
                       coalesce(q.total_tokens_used, 0) AS total_tokens_used,
                       q.daily_date,
                       coalesce(q.daily_tokens_used, 0) AS daily_tokens_used,
                       coalesce(q.bonus_tokens, 0) AS bonus_tokens,
                       coalesce(q.reset_count, 0) AS reset_count
                FROM users u
                LEFT JOIN user_system_ai_quotas q ON q.user_id = u.id
                """ + where + """
                ORDER BY coalesce(q.total_tokens_used, 0) DESC, u.created_at DESC
                LIMIT ? OFFSET ?
                """, (rs, r) -> {
            LocalDate dailyDate = rs.getObject("daily_date", LocalDate.class);
            long dailyUsed = (dailyDate != null && dailyDate.equals(todayUtc)) ? rs.getLong("daily_tokens_used") : 0L;
            long totalUsed = rs.getLong("total_tokens_used");
            long bonus = rs.getLong("bonus_tokens");
            long totalLimit = safeAdd(config.total30dTokenLimit(), bonus);
            Instant firstUsedAt = toInstant(rs.getObject("first_used_at"));
            Instant expiresAt = toInstant(rs.getObject("expires_at"));
            boolean expired = expiresAt != null && !now.isBefore(expiresAt);
            boolean exhausted = totalUsed >= totalLimit;
            return new AdminUserQuotaRow(
                    (UUID) rs.getObject("user_id"),
                    rs.getString("email"),
                    rs.getString("display_name"),
                    dailyUsed,
                    config.dailyTokenLimit(),
                    totalUsed,
                    totalLimit,
                    bonus,
                    firstUsedAt,
                    expiresAt,
                    rs.getInt("reset_count"),
                    exhausted,
                    expired
            );
        }, pageParams.toArray());

        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / safeSize);
        return new AdminUserQuotaPage(rows, safePage, safeSize, totalElements, totalPages);
    }

    public UserQuotaStatus resetUserQuota(Principal admin, UUID userId, Long bonusTokens) {
        access.requireSystemAdmin(admin);
        if (bonusTokens != null && bonusTokens < 0) {
            throw AiException.invalidInput("Bonus tokens must be non-negative.");
        }
        Integer exists = jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, userId);
        if (exists == null || exists == 0) {
            throw AiException.notFound("User not found.");
        }
        long bonus = bonusTokens != null ? bonusTokens : 0L;
        LocalDate todayUtc = clock.instant().atZone(ZoneOffset.UTC).toLocalDate();
        jdbc.update("""
                INSERT INTO user_system_ai_quotas (
                    user_id, first_used_at, expires_at, total_tokens_used, daily_date, daily_tokens_used, bonus_tokens, reset_count, updated_at
                )
                VALUES (?, NULL, NULL, 0, ?, 0, ?, 1, now())
                ON CONFLICT (user_id) DO UPDATE SET
                    first_used_at = NULL,
                    expires_at = NULL,
                    total_tokens_used = 0,
                    daily_date = excluded.daily_date,
                    daily_tokens_used = 0,
                    bonus_tokens = excluded.bonus_tokens,
                    reset_count = user_system_ai_quotas.reset_count + 1,
                    updated_at = now()
                """, userId, todayUtc, bonus);
        return getUserQuotaStatus(userId);
    }

    private List<SystemProviderSummary> listProvidersInternal() {
        return jdbc.query("""
                SELECT id, name, provider, base_url, model, encrypted_credential, enabled, is_active, updated_at
                FROM system_ai_providers
                ORDER BY is_active DESC, created_at ASC, name ASC
                """, (rs, row) -> new SystemProviderSummary(
                (UUID) rs.getObject("id"),
                rs.getString("name"),
                rs.getString("provider"),
                rs.getString("base_url"),
                rs.getString("model"),
                rs.getBoolean("enabled"),
                rs.getBoolean("is_active"),
                rs.getString("encrypted_credential") != null,
                toInstant(rs.getObject("updated_at"))
        ));
    }

    private StoredSystemProvider findProviderById(UUID id) {
        return jdbc.query("""
                SELECT id, name, provider, base_url, model, encrypted_credential, enabled, is_active
                FROM system_ai_providers WHERE id = ?
                """, (rs, row) -> mapStored(rs), id).stream().findFirst().orElse(null);
    }

    private StoredSystemProvider requireProviderById(UUID id) {
        StoredSystemProvider found = findProviderById(id);
        if (found == null) {
            throw AiException.notFound("System AI provider not found.");
        }
        return found;
    }

    private SystemProviderSummary toSummary(StoredSystemProvider p) {
        Instant updatedAt = jdbc.queryForObject("SELECT updated_at FROM system_ai_providers WHERE id = ?",
                (rs, r) -> toInstant(rs.getObject("updated_at")), p.id());
        return new SystemProviderSummary(p.id(), p.name(), p.provider().name(), p.baseUrl(), p.model(),
                p.enabled(), p.active(), p.encryptedCredential() != null, updatedAt);
    }

    private StoredSystemProvider mapStored(ResultSet rs) throws SQLException {
        return new StoredSystemProvider(
                (UUID) rs.getObject("id"),
                rs.getString("name"),
                AiProviderType.parse(rs.getString("provider")),
                rs.getString("base_url"),
                rs.getString("model"),
                rs.getString("encrypted_credential"),
                rs.getBoolean("enabled"),
                rs.getBoolean("is_active")
        );
    }

    private ValidatedProvider probeProvider(Principal admin, SystemProviderRequest input, StoredSystemProvider previous) {
        if (input == null) {
            throw AiException.invalidInput("Provider payload is required.");
        }
        AiProviderType provider = AiProviderType.parse(input.provider());
        if (provider == AiProviderType.OPENAI) {
            throw AiException.invalidInput("Select an official, custom, or self-hosted provider.");
        }
        String name = input.name() == null ? "" : input.name().strip();
        String model = input.model() == null ? "" : input.model().strip();
        if (name.isEmpty() || name.length() > 80 || name.chars().anyMatch(Character::isISOControl)) {
            throw AiException.invalidInput("Enter a valid provider name (1 to 80 characters).");
        }
        if (model.isEmpty() || model.length() > 140 || model.chars().anyMatch(Character::isISOControl)) {
            throw AiException.invalidInput("Enter a valid model ID (1 to 140 characters).");
        }
        String url = endpoints.validate(input.baseUrl(), provider).toString();
        if (url.length() > 1024) {
            throw AiException.invalidInput("API endpoint URL is too long.");
        }
        String key = input.apiKey() == null ? "" : input.apiKey().strip();
        if (key.isEmpty() && previous != null && previous.encryptedCredential() != null) {
            if (previous.baseUrl().equals(url) && previous.provider() == provider) {
                key = cipher.decrypt(previous.encryptedCredential());
            } else if (provider.isCloud()) {
                throw AiException.invalidInput("Supply a new API key when changing the provider or endpoint.");
            }
        }
        if ((key.isEmpty() && provider.isCloud()) || key.length() > 4096
                || key.chars().anyMatch(ch -> ch < 33 || ch > 126)) {
            throw AiException.invalidInput("Enter a valid API key.");
        }
        if (!limiter.retryAfter("admin-system-ai-test", admin.userId().toString(), 20, Duration.ofMinutes(1)).isZero()) {
            throw new AiException(HttpStatus.TOO_MANY_REQUESTS, "AI_TEST_LIMIT", "Too many checks. Try again in a minute.");
        }
        var reply = client.probe(new OpenAiCompatibleClient.CompletionRequest(
                provider, url, model, key,
                List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "Return this JSON object only: {\"ready\":true}")),
                0.0), false);
        if (!Boolean.TRUE.equals(reply.outputJson().get("ready"))) {
            throw AiException.unavailable("Provider did not confirm readiness.");
        }
        return new ValidatedProvider(name, provider, url, model, key.isEmpty() ? null : cipher.encrypt(key));
    }

    private record ValidatedProvider(String name, AiProviderType provider, String baseUrl, String model, String encryptedCredential) {}
    private record QuotaRow(Instant firstUsedAt, Instant expiresAt, long totalTokensUsed, LocalDate dailyDate,
                            long dailyTokensUsed, long bonusTokens, int resetCount) {}

    private static long safeAdd(long a, long b) {
        try {
            return Math.addExact(a, b);
        } catch (ArithmeticException ex) {
            return Long.MAX_VALUE;
        }
    }

    private static Instant toInstant(Object value) {
        if (value == null) return null;
        if (value instanceof Instant i) return i;
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof OffsetDateTime odt) return odt.toInstant();
        return null;
    }
}
