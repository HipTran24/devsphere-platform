package com.project.devsphere.ai.application;

import com.project.devsphere.ai.api.dto.*;
import com.project.devsphere.ai.application.AiConnectionConfigService.StoredAiConnection;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiPrivacyPolicy;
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

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

@Service
public class AiProviderSettings {

    public static final String SOURCE_SYSTEM = "SYSTEM";
    public static final String SOURCE_PERSONAL = "PERSONAL";

    public record PersonalConnectionItem(
            UUID connectionId,
            String id,
            String provider,
            String baseUrl,
            String model,
            boolean enabled,
            boolean apiKeyConfigured,
            boolean active
    ) {}

    public record View(
            AiConnectionSummaryResponse connection,
            AiProviderPolicy.Policy policy,
            List<PersonalConnectionItem> connections,
            String activeSource,
            UUID activeConnectionId,
            SystemAiService.PublicSystemAiSummary systemAi,
            SystemAiService.UserQuotaStatus quota
    ) {}

    public record ActivePersonalConnection(
            UUID connectionId,
            StoredAiConnection connection
    ) {}

    private record StoredPersonalRow(
            UUID connectionId,
            String name,
            AiProviderType provider,
            String baseUrl,
            String model,
            String encryptedCredential
    ) {
        StoredAiConnection toStored() {
            return new StoredAiConnection(name, provider, baseUrl, model, true, encryptedCredential);
        }
    }

    private record UserPreferenceRow(String activeSource, UUID activeConnectionId) {}

    private final JdbcTemplate jdbc;
    private final AiProviderPolicy policy;
    private final AiEndpointValidator endpoints;
    private final AiSecretCipher cipher;
    private final OpenAiCompatibleClient client;
    private final DistributedRateLimiter limiter;
    private final AiConnectionConfigService config;
    private final TransactionTemplate tx;
    private final AccessPolicy access;
    private final SystemAiService systemAiService;

    public AiProviderSettings(JdbcTemplate jdbc, AiProviderPolicy policy, AiEndpointValidator endpoints,
                              AiSecretCipher cipher, OpenAiCompatibleClient client, DistributedRateLimiter limiter,
                              AiConnectionConfigService config, TransactionTemplate tx, AccessPolicy access,
                              SystemAiService systemAiService) {
        this.jdbc = jdbc;
        this.policy = policy;
        this.endpoints = endpoints;
        this.cipher = cipher;
        this.client = client;
        this.limiter = limiter;
        this.config = config;
        this.tx = tx;
        this.access = access;
        this.systemAiService = systemAiService;
    }

    StoredAiConnection personal(UUID userId) {
        ActivePersonalConnection active = activePersonal(userId);
        return active != null ? active.connection() : null;
    }

    public ActivePersonalConnection activePersonal(UUID userId) {
        List<StoredPersonalRow> all = listPersonalRows(userId);
        if (all.isEmpty()) {
            return null;
        }
        UserPreferenceRow pref = loadPreference(userId);
        if (pref != null && SOURCE_SYSTEM.equals(pref.activeSource())) {
            return null;
        }
        if (pref != null && pref.activeConnectionId() != null) {
            for (StoredPersonalRow row : all) {
                if (row.connectionId().equals(pref.activeConnectionId())) {
                    return new ActivePersonalConnection(row.connectionId(), row.toStored());
                }
            }
        }
        // Legacy fallback when preference row is absent but personal connection exists
        if (pref == null) {
            StoredPersonalRow first = all.getFirst();
            return new ActivePersonalConnection(first.connectionId(), first.toStored());
        }
        return null;
    }

    public View view(UUID userId) {
        List<StoredPersonalRow> rows = listPersonalRows(userId);
        UserPreferenceRow pref = loadPreference(userId);
        var currentPolicy = policy.current();
        var systemSummary = systemAiService.publicSummary();
        var quotaStatus = systemAiService.getUserQuotaStatus(userId);

        String activeSource = SOURCE_SYSTEM;
        UUID activeConnectionId = null;
        StoredPersonalRow activeRow = null;

        if (!rows.isEmpty()) {
            if (pref == null) {
                // Legacy user who had a personal connection before V023 preference existed
                activeRow = rows.getFirst();
                activeSource = SOURCE_PERSONAL;
                activeConnectionId = activeRow.connectionId();
            } else if (SOURCE_PERSONAL.equals(pref.activeSource())) {
                if (pref.activeConnectionId() != null) {
                    activeRow = rows.stream()
                            .filter(r -> r.connectionId().equals(pref.activeConnectionId()))
                            .findFirst().orElse(null);
                }
                if (activeRow != null) {
                    activeSource = SOURCE_PERSONAL;
                    activeConnectionId = activeRow.connectionId();
                } else {
                    activeSource = SOURCE_SYSTEM;
                    activeConnectionId = null;
                }
            }
        }

        UUID finalActiveId = activeConnectionId;
        List<PersonalConnectionItem> items = rows.stream().map(r -> new PersonalConnectionItem(
                r.connectionId(),
                r.name(),
                r.provider().name(),
                r.baseUrl(),
                r.model(),
                AiProviderPolicy.allowed(currentPolicy, r.provider(), r.baseUrl()),
                r.encryptedCredential() != null,
                finalActiveId != null && finalActiveId.equals(r.connectionId())
        )).toList();

        AiConnectionSummaryResponse activeSummary = activeRow == null ? null : new AiConnectionSummaryResponse(
                activeRow.name(),
                activeRow.provider().name(),
                activeRow.baseUrl(),
                activeRow.model(),
                AiProviderPolicy.allowed(currentPolicy, activeRow.provider(), activeRow.baseUrl()),
                activeRow.encryptedCredential() != null
        );

        return new View(activeSummary, currentPolicy, items, activeSource, activeConnectionId, systemSummary, quotaStatus);
    }

    public void test(Principal actor, AiConnectionInput input) {
        test(actor, input, null);
    }

    public void test(Principal actor, AiConnectionInput input, UUID connectionId) {
        StoredPersonalRow previous = connectionId != null
                ? findPersonalRow(actor.userId(), connectionId)
                : findDefaultPreviousForLegacy(actor.userId(), input != null ? input.id() : null);
        probe(actor, input, previous != null ? previous.toStored() : null, true, AiPrivacyPolicy.CLOUD_ALLOWED);
    }

    /**
     * Legacy single-connection save endpoint ({@code PUT /api/v1/users/me/ai/provider}).
     * Updates the active/matching personal connection (or creates one) and switches active source to PERSONAL.
     */
    public View save(Principal actor, AiConnectionInput input) {
        StoredPersonalRow previous = findDefaultPreviousForLegacy(actor.userId(), input != null ? input.id() : null);
        var checked = probe(actor, input, previous != null ? previous.toStored() : null, true, AiPrivacyPolicy.CLOUD_ALLOWED);
        return tx.execute(status -> {
            lockUser(actor.userId());
            StoredPersonalRow latest = previous != null
                    ? findPersonalRow(actor.userId(), previous.connectionId())
                    : findDefaultPreviousForLegacy(actor.userId(), checked.id());
            if (!Objects.equals(previous, latest)) {
                throw AiException.conflict("AI_CONNECTION_CONFLICT", "Refresh the connection and retry.");
            }
            policy.requireAllowed(checked.provider(), checked.baseUrl());
            UUID targetId;
            if (previous != null) {
                targetId = previous.connectionId();
                try {
                    jdbc.update("""
                            UPDATE user_ai_connections
                            SET name=?, provider=?, base_url=?, model=?, encrypted_credential=?, updated_at=now()
                            WHERE id=? AND user_id=?
                            """, checked.id(), checked.provider().name(), checked.baseUrl(), checked.model(),
                            checked.encryptedCredential(), targetId, actor.userId());
                } catch (DuplicateKeyException ex) {
                    throw AiException.conflict("AI_CONNECTION_NAME_EXISTS", "You already have a personal AI connection with this name.");
                }
            } else {
                targetId = UUID.randomUUID();
                try {
                    jdbc.update("""
                            INSERT INTO user_ai_connections(id, user_id, name, provider, base_url, model, encrypted_credential)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """, targetId, actor.userId(), checked.id(), checked.provider().name(),
                            checked.baseUrl(), checked.model(), checked.encryptedCredential());
                } catch (DuplicateKeyException ex) {
                    throw AiException.conflict("AI_CONNECTION_NAME_EXISTS", "You already have a personal AI connection with this name.");
                }
            }
            savePreference(actor.userId(), SOURCE_PERSONAL, targetId);
            if (previous == null || !previous.baseUrl().equals(checked.baseUrl()) || previous.provider() != checked.provider()) {
                invalidateSourceGrants(actor.userId());
            }
            return view(actor.userId());
        });
    }

    /**
     * Adds a new personal AI connection so users can plug in multiple keys and switch freely.
     */
    public View createConnection(Principal actor, AiConnectionInput input, boolean activate) {
        var checked = probe(actor, input, null, true, AiPrivacyPolicy.CLOUD_ALLOWED);
        return tx.execute(status -> {
            lockUser(actor.userId());
            policy.requireAllowed(checked.provider(), checked.baseUrl());
            UUID id = UUID.randomUUID();
            try {
                jdbc.update("""
                        INSERT INTO user_ai_connections(id, user_id, name, provider, base_url, model, encrypted_credential)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """, id, actor.userId(), checked.id(), checked.provider().name(),
                        checked.baseUrl(), checked.model(), checked.encryptedCredential());
            } catch (DuplicateKeyException ex) {
                throw AiException.conflict("AI_CONNECTION_NAME_EXISTS", "You already have a personal AI connection with this name.");
            }
            if (activate) {
                savePreference(actor.userId(), SOURCE_PERSONAL, id);
                invalidateSourceGrants(actor.userId());
            }
            return view(actor.userId());
        });
    }

    public View updateConnection(Principal actor, UUID connectionId, AiConnectionInput input) {
        StoredPersonalRow previous = requirePersonalRow(actor.userId(), connectionId);
        var checked = probe(actor, input, previous.toStored(), true, AiPrivacyPolicy.CLOUD_ALLOWED);
        return tx.execute(status -> {
            lockUser(actor.userId());
            StoredPersonalRow latest = findPersonalRow(actor.userId(), connectionId);
            if (!Objects.equals(previous, latest)) {
                throw AiException.conflict("AI_CONNECTION_CONFLICT", "Refresh the connection and retry.");
            }
            policy.requireAllowed(checked.provider(), checked.baseUrl());
            try {
                jdbc.update("""
                        UPDATE user_ai_connections
                        SET name=?, provider=?, base_url=?, model=?, encrypted_credential=?, updated_at=now()
                        WHERE id=? AND user_id=?
                        """, checked.id(), checked.provider().name(), checked.baseUrl(), checked.model(),
                        checked.encryptedCredential(), connectionId, actor.userId());
            } catch (DuplicateKeyException ex) {
                throw AiException.conflict("AI_CONNECTION_NAME_EXISTS", "You already have a personal AI connection with this name.");
            }
            if (!previous.baseUrl().equals(checked.baseUrl()) || previous.provider() != checked.provider()) {
                invalidateSourceGrants(actor.userId());
            }
            return view(actor.userId());
        });
    }

    public View deleteConnection(UUID userId, UUID connectionId) {
        return tx.execute(status -> {
            lockUser(userId);
            UserPreferenceRow pref = loadPreference(userId);
            int deleted = jdbc.update("DELETE FROM user_ai_connections WHERE id=? AND user_id=?", connectionId, userId);
            if (deleted == 0) {
                throw AiException.notFound("Personal AI connection not found.");
            }
            if (pref != null && connectionId.equals(pref.activeConnectionId())) {
                savePreference(userId, SOURCE_SYSTEM, null);
                invalidateSourceGrants(userId);
            }
            return view(userId);
        });
    }

    public View setActiveSource(Principal actor, String rawSource, UUID connectionId) {
        String source = rawSource == null ? "" : rawSource.trim().toUpperCase(Locale.ROOT);
        if (!SOURCE_SYSTEM.equals(source) && !SOURCE_PERSONAL.equals(source)) {
            throw AiException.invalidInput("Active AI source must be SYSTEM or PERSONAL.");
        }
        return tx.execute(status -> {
            lockUser(actor.userId());
            UserPreferenceRow previous = loadPreference(actor.userId());
            UUID nextConnectionId = null;
            if (SOURCE_PERSONAL.equals(source)) {
                if (connectionId == null) {
                    throw AiException.invalidInput("Select a personal AI connection to activate.");
                }
                requirePersonalRow(actor.userId(), connectionId);
                nextConnectionId = connectionId;
            }
            boolean changed = previous == null
                    || !source.equals(previous.activeSource())
                    || !Objects.equals(nextConnectionId, previous.activeConnectionId());
            savePreference(actor.userId(), source, nextConnectionId);
            if (changed) {
                invalidateSourceGrants(actor.userId());
            }
            return view(actor.userId());
        });
    }

    private void lockUser(UUID userId) {
        jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", UUID.class, userId);
    }

    /**
     * Legacy delete endpoint ({@code DELETE /api/v1/users/me/ai/provider}): removes personal connections
     * and resets active source to SYSTEM / workspace default.
     */
    public void delete(UUID userId) {
        tx.executeWithoutResult(status -> {
            lockUser(userId);
            boolean removed = jdbc.update("DELETE FROM user_ai_connections WHERE user_id=?", userId) > 0;
            savePreference(userId, SOURCE_SYSTEM, null);
            if (removed) invalidateSourceGrants(userId);
        });
    }

    private List<StoredPersonalRow> listPersonalRows(UUID userId) {
        return jdbc.query("""
                SELECT id, name, provider, base_url, model, encrypted_credential
                FROM user_ai_connections
                WHERE user_id=?
                ORDER BY updated_at DESC, name ASC
                """, (rs, row) -> new StoredPersonalRow(
                (UUID) rs.getObject("id"),
                rs.getString("name"),
                AiProviderType.parse(rs.getString("provider")),
                rs.getString("base_url"),
                rs.getString("model"),
                rs.getString("encrypted_credential")
        ), userId);
    }

    private StoredPersonalRow findPersonalRow(UUID userId, UUID connectionId) {
        return jdbc.query("""
                SELECT id, name, provider, base_url, model, encrypted_credential
                FROM user_ai_connections
                WHERE id=? AND user_id=?
                """, (rs, row) -> new StoredPersonalRow(
                (UUID) rs.getObject("id"),
                rs.getString("name"),
                AiProviderType.parse(rs.getString("provider")),
                rs.getString("base_url"),
                rs.getString("model"),
                rs.getString("encrypted_credential")
        ), connectionId, userId).stream().findFirst().orElse(null);
    }

    private StoredPersonalRow requirePersonalRow(UUID userId, UUID connectionId) {
        StoredPersonalRow found = findPersonalRow(userId, connectionId);
        if (found == null) {
            throw AiException.notFound("Personal AI connection not found.");
        }
        return found;
    }

    private StoredPersonalRow findDefaultPreviousForLegacy(UUID userId, String inputName) {
        List<StoredPersonalRow> rows = listPersonalRows(userId);
        if (rows.isEmpty()) return null;
        UserPreferenceRow pref = loadPreference(userId);
        if (pref != null && pref.activeConnectionId() != null) {
            for (StoredPersonalRow r : rows) {
                if (r.connectionId().equals(pref.activeConnectionId())) return r;
            }
        }
        if (inputName != null && !inputName.isBlank()) {
            String trimmed = inputName.strip();
            for (StoredPersonalRow r : rows) {
                if (r.name().equals(trimmed)) return r;
            }
        }
        return rows.getFirst();
    }

    private UserPreferenceRow loadPreference(UUID userId) {
        return jdbc.query("SELECT active_source, active_connection_id FROM user_ai_preferences WHERE user_id=?",
                (rs, row) -> new UserPreferenceRow(
                        rs.getString("active_source"),
                        (UUID) rs.getObject("active_connection_id")
                ), userId).stream().findFirst().orElse(null);
    }

    private void savePreference(UUID userId, String activeSource, UUID activeConnectionId) {
        jdbc.update("""
                INSERT INTO user_ai_preferences(user_id, active_source, active_connection_id, updated_at)
                VALUES (?, ?, ?, now())
                ON CONFLICT (user_id) DO UPDATE SET
                    active_source = excluded.active_source,
                    active_connection_id = excluded.active_connection_id,
                    updated_at = now()
                """, userId, activeSource, activeConnectionId);
    }

    private void invalidateSourceGrants(UUID userId) {
        jdbc.update("""
                UPDATE project_ai_access a SET status='REVOKED'
                WHERE requester_id=? AND capability='REPOSITORY_CONTEXT' AND status IN ('PENDING','APPROVED')
                AND NOT EXISTS (SELECT 1 FROM project_ai_preferences p
                  WHERE p.project_id=a.project_id AND p.user_id=a.requester_id AND p.mode='WORKSPACE')
                """, userId);
    }

    public AiWorkspaceConfigResponse workspace(Principal actor, UUID workspaceId, AiConnectionInput input, boolean save) {
        access.requireWorkspaceOwner(actor, workspaceId);
        var current = config.loadConfigRecord(workspaceId, false);
        var previous = current.connections().stream().filter(c -> c.id().equals(input.id().strip())).findFirst().orElse(null);
        var checked = probe(actor, input, previous, false, current.privacyPolicy());
        if (!save) return null;
        return tx.execute(status -> {
            var latest = config.loadConfigRecord(workspaceId, true);
            if (!latest.equals(current)) throw AiException.conflict("AI_CONNECTION_CONFLICT", "Refresh the workspace and retry.");
            var connections = new ArrayList<AiConnectionInput>();
            for (var c : current.connections()) {
                if (!c.id().equals(checked.id())) connections.add(new AiConnectionInput(c.id(), c.provider().name(),
                        c.baseUrl(), c.model(), c.enabled(), null));
            }
            connections.add(new AiConnectionInput(checked.id(), checked.provider().name(), checked.baseUrl(),
                    checked.model(), true, cipher.decrypt(checked.encryptedCredential())));
            config.updateConnections(actor, workspaceId, new UpdateAiConnectionsRequest(connections));
            var routes = new LinkedHashMap<String, String>();
            for (var type : AiJob.JobType.values()) routes.put(type.name(), checked.id());
            return config.updateRoutes(actor, workspaceId, new UpdateAiRoutesRequest(routes));
        });
    }

    private StoredAiConnection probe(Principal actor, AiConnectionInput input, StoredAiConnection previous,
                                     boolean personal, AiPrivacyPolicy privacy) {
        var provider = AiProviderType.parse(input.provider());
        if (provider == AiProviderType.OPENAI) throw AiException.invalidInput("Select an official or custom provider.");
        if (privacy == AiPrivacyPolicy.SELF_HOST_ONLY && provider.isCloud()) {
            throw AiException.accessDenied("This workspace requires a self-hosted provider.");
        }
        String url = (personal ? endpoints.validatePersonal(input.baseUrl(), provider)
                : endpoints.validate(input.baseUrl(), provider)).toString();
        policy.requireAllowed(provider, url);
        String key = input.apiKey() == null ? "" : input.apiKey().strip();
        if (key.isEmpty() && previous != null && previous.encryptedCredential() != null) {
            boolean legacyDeepSeek = !personal && previous.provider() == AiProviderType.OPENAI
                    && previous.baseUrl().equals(DeepSeekSetupService.BASE) && provider == AiProviderType.DEEPSEEK;
            if (legacyDeepSeek || (previous.baseUrl().equals(url) && previous.provider() == provider)) {
                key = cipher.decrypt(previous.encryptedCredential());
            } else if (provider.isCloud()) {
                throw AiException.invalidInput("Supply a new key when changing the destination.");
            }
        }
        if ((key.isEmpty() && provider.isCloud()) || key.length() > 4096
                || key.chars().anyMatch(ch -> ch < 33 || ch > 126)) {
            throw AiException.invalidInput("Enter a valid API key.");
        }
        if (url.length() > 1024 || input.id().chars().anyMatch(Character::isISOControl)
                || input.model().chars().anyMatch(Character::isISOControl)) {
            throw AiException.invalidInput("Check the provider name, endpoint and model.");
        }
        if (!limiter.retryAfter("ai-provider-test", actor.userId().toString(), 12, Duration.ofMinutes(1)).isZero()) {
            throw new AiException(HttpStatus.TOO_MANY_REQUESTS, "AI_TEST_LIMIT", "Too many checks. Try again in a minute.");
        }
        var reply = client.probe(new OpenAiCompatibleClient.CompletionRequest(provider, url, input.model().strip(), key,
                List.of(new OpenAiCompatibleClient.ChatPromptMessage("user", "Return this JSON object only: {\"ready\":true}")), 0.0), personal);
        if (!Boolean.TRUE.equals(reply.outputJson().get("ready"))) throw AiException.unavailable("Provider did not confirm readiness.");
        return new StoredAiConnection(input.id().strip(), provider, url, input.model().strip(), true,
                key.isEmpty() ? null : cipher.encrypt(key));
    }
}
