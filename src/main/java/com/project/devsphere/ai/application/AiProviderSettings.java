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
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

@Service
public class AiProviderSettings {
    public record View(AiConnectionSummaryResponse connection, AiProviderPolicy.Policy policy) {}
    private final JdbcTemplate jdbc;
    private final AiProviderPolicy policy;
    private final AiEndpointValidator endpoints;
    private final AiSecretCipher cipher;
    private final OpenAiCompatibleClient client;
    private final DistributedRateLimiter limiter;
    private final AiConnectionConfigService config;
    private final TransactionTemplate tx;
    private final AccessPolicy access;

    public AiProviderSettings(JdbcTemplate jdbc, AiProviderPolicy policy, AiEndpointValidator endpoints,
                              AiSecretCipher cipher, OpenAiCompatibleClient client, DistributedRateLimiter limiter,
                              AiConnectionConfigService config, TransactionTemplate tx, AccessPolicy access) {
        this.jdbc = jdbc;
        this.policy = policy;
        this.endpoints = endpoints;
        this.cipher = cipher;
        this.client = client;
        this.limiter = limiter;
        this.config = config;
        this.tx = tx;
        this.access = access;
    }

    StoredAiConnection personal(UUID userId) {
        return jdbc.query("SELECT * FROM user_ai_connections WHERE user_id=?", (rs, row) ->
                new StoredAiConnection(rs.getString("name"), AiProviderType.parse(rs.getString("provider")),
                        rs.getString("base_url"), rs.getString("model"), true, rs.getString("encrypted_credential")),
                userId).stream().findFirst().orElse(null);
    }

    public View view(UUID userId) {
        var c = personal(userId);
        var current = policy.current();
        return new View(c == null ? null : new AiConnectionSummaryResponse(c.id(), c.provider().name(), c.baseUrl(),
                c.model(), AiProviderPolicy.allowed(current, c.provider(), c.baseUrl()), c.encryptedCredential() != null), current);
    }

    public void test(Principal actor, AiConnectionInput input) {
        probe(actor, input, personal(actor.userId()), true, AiPrivacyPolicy.CLOUD_ALLOWED);
    }

    public View save(Principal actor, AiConnectionInput input) {
        var previous = personal(actor.userId());
        var c = probe(actor, input, previous, true, AiPrivacyPolicy.CLOUD_ALLOWED);
        return tx.execute(status -> {
            // A slow probe in a second tab must not resurrect a deleted key.
            lockUser(actor.userId());
            if (!Objects.equals(previous, personal(actor.userId()))) {
                throw AiException.conflict("AI_CONNECTION_CONFLICT", "Refresh the connection and retry.");
            }
            policy.requireAllowed(c.provider(), c.baseUrl());
            jdbc.update("""
                    INSERT INTO user_ai_connections(user_id,name,provider,base_url,model,encrypted_credential)
                    VALUES (?,?,?,?,?,?)
                    ON CONFLICT (user_id) DO UPDATE SET name=excluded.name,provider=excluded.provider,
                        base_url=excluded.base_url,model=excluded.model,encrypted_credential=excluded.encrypted_credential,
                        updated_at=now()
                    """, actor.userId(), c.id(), c.provider().name(), c.baseUrl(), c.model(), c.encryptedCredential());
            if (previous == null || !previous.baseUrl().equals(c.baseUrl()) || previous.provider() != c.provider()) {
                invalidateSourceGrants(actor.userId());
            }
            return view(actor.userId());
        });
    }

    private void lockUser(UUID userId) {
        jdbc.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", UUID.class, userId);
    }

    public void delete(UUID userId) {
        tx.executeWithoutResult(status -> {
            lockUser(userId);
            if (jdbc.update("DELETE FROM user_ai_connections WHERE user_id=?", userId) > 0) invalidateSourceGrants(userId);
        });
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
