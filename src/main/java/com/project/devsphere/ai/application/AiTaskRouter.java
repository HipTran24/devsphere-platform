package com.project.devsphere.ai.application;

import com.project.devsphere.ai.application.AiConnectionConfigService.StoredAiConnection;
import com.project.devsphere.ai.application.AiConnectionConfigService.WorkspaceAiConfigRecord;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiPrivacyPolicy;
import com.project.devsphere.ai.domain.AiProviderType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Resolves {@code (actor, workspaceId, projectId, jobType)} to an active AI connection:
 * <ul>
 *   <li>{@code WORKSPACE} mode: workspace-configured connection.</li>
 *   <li>{@code AUTO} mode: active personal connection if selected, otherwise active System AI
 *       (enforcing daily + 30-day quota), falling back to workspace connection if no System AI is active.</li>
 *   <li>Under {@code SELF_HOST_ONLY}, cloud connections are strictly rejected prior to HTTP I/O.</li>
 * </ul>
 */
@Component
public class AiTaskRouter {

    public enum AiRouteSource { SYSTEM, PERSONAL, WORKSPACE }

    private static final String DEFAULT_CONNECTION_PLACEHOLDER = "default-ai-connection";

    private final AiConnectionConfigService configService;
    private final AiEndpointValidator endpointValidator;
    private final AiSecretCipher secretCipher;
    private final AiProviderSettings settings;
    private final ProjectAiPreferences preferences;
    private final SystemAiService systemAiService;

    public AiTaskRouter(AiConnectionConfigService configService, AiEndpointValidator endpointValidator,
                        AiSecretCipher secretCipher, AiProviderSettings settings, ProjectAiPreferences preferences) {
        this(configService, endpointValidator, secretCipher, settings, preferences, null);
    }

    @Autowired
    public AiTaskRouter(AiConnectionConfigService configService, AiEndpointValidator endpointValidator,
                        AiSecretCipher secretCipher, AiProviderSettings settings, ProjectAiPreferences preferences,
                        SystemAiService systemAiService) {
        this.settings = settings;
        this.preferences = preferences;
        this.configService = configService;
        this.endpointValidator = endpointValidator;
        this.secretCipher = secretCipher;
        this.systemAiService = systemAiService;
    }

    public ResolvedAiRoute resolveFor(UUID actor, UUID workspaceId, UUID projectId, AiJob.JobType jobType,
                                      String requestedConnectionId) {
        var mode = preferences.requireEnabled(actor, workspaceId, projectId);
        var config = configService.loadConfigRecord(workspaceId, false);
        if (mode == ProjectAiPreferences.Mode.WORKSPACE) {
            return resolveFromConfig(config, jobType, requestedConnectionId);
        }

        // AUTO mode: honor user's active personal connection if selected, otherwise default to System AI
        var activePersonal = settings.activePersonal(actor);
        if (activePersonal != null) {
            var personal = activePersonal.connection();
            // Under self-host-only, users may only supply their own key for a workspace-approved destination.
            if (config.privacyPolicy() == AiPrivacyPolicy.SELF_HOST_ONLY && (personal.provider().isCloud()
                    || config.connections().stream().noneMatch(c -> c.enabled() && !c.provider().isCloud()
                            && c.baseUrl().equals(personal.baseUrl())))) {
                throw new AiException(org.springframework.http.HttpStatus.FORBIDDEN, "AI_LOCAL_REQUIRED",
                        "Select the workspace provider in your project policy for self-hosted access.");
            }
            var uri = endpointValidator.validatePersonal(personal.baseUrl(), personal.provider());
            configService.requireAllowed(personal.provider(), uri.toString());
            return new ResolvedAiRoute("personal", personal.provider(), uri.toString(), personal.model(),
                    secretCipher.decrypt(personal.encryptedCredential()), config.privacyPolicy(), true,
                    AiRouteSource.PERSONAL, activePersonal.connectionId(), personal.id());
        }

        // Default to platform System AI when Admin has an active provider configured
        var systemProvider = systemAiService != null ? systemAiService.activeProvider() : null;
        if (systemProvider != null) {
            if (config.privacyPolicy() == AiPrivacyPolicy.SELF_HOST_ONLY && systemProvider.provider().isCloud()) {
                return resolveFromConfig(config, jobType, requestedConnectionId);
            }
            systemAiService.requireQuotaAvailable(actor);
            URI uri = endpointValidator.validate(systemProvider.baseUrl(), systemProvider.provider());
            String decryptedKey = secretCipher.decrypt(systemProvider.encryptedCredential());
            return new ResolvedAiRoute("system", systemProvider.provider(), uri.toString(), systemProvider.model(),
                    decryptedKey, config.privacyPolicy(), false,
                    AiRouteSource.SYSTEM, systemProvider.id(), systemProvider.name());
        }

        return resolveFromConfig(config, jobType, requestedConnectionId);
    }

    void requireUnchanged(ResolvedAiRoute route, UUID actor, UUID workspaceId, UUID projectId, AiJob.JobType type) {
        if (!route.equals(resolveFor(actor, workspaceId, projectId, type, null))) {
            throw AiException.conflict("AI_ROUTE_CHANGED", "AI connection changed. Please retry.");
        }
    }

    public ResolvedAiRoute resolve(UUID workspaceId, AiJob.JobType jobType) {
        return resolve(workspaceId, jobType, null);
    }

    public ResolvedAiRoute resolve(UUID workspaceId, AiJob.JobType jobType, String requestedConnectionId) {
        if (workspaceId == null) {
            throw AiException.invalidInput("workspaceId must not be null");
        }
        WorkspaceAiConfigRecord config = configService.loadConfigRecord(workspaceId, false);
        return resolveFromConfig(config, jobType, requestedConnectionId);
    }

    ResolvedAiRoute resolveFromConfig(
            WorkspaceAiConfigRecord config,
            AiJob.JobType jobType,
            String requestedConnectionId) {
        if (config == null) {
            throw AiException.unavailable("Workspace AI configuration is unavailable");
        }
        if (jobType == null) {
            throw AiException.invalidInput("jobType must not be null");
        }

        AiPrivacyPolicy policy = config.privacyPolicy() != null
                ? config.privacyPolicy()
                : AiPrivacyPolicy.CLOUD_ALLOWED;

        Map<String, StoredAiConnection> byId = new LinkedHashMap<>();
        for (StoredAiConnection conn : config.connections()) {
            byId.put(conn.id(), conn);
        }

        StoredAiConnection selected = selectConnection(policy, byId, config.connections(), config.routes(), jobType, requestedConnectionId);

        URI validatedUri;
        try {
            validatedUri = endpointValidator.validate(selected.baseUrl(), selected.provider());
        } catch (AiException ex) {
            throw AiException.unavailable("Configured AI connection '" + selected.id() + "' failed endpoint validation");
        }

        configService.requireAllowed(selected.provider(), validatedUri.toString());
        String decryptedApiKey = secretCipher.decrypt(selected.encryptedCredential());
        return new ResolvedAiRoute(
                selected.id(),
                selected.provider(),
                validatedUri.toString(),
                selected.model(),
                decryptedApiKey,
                policy,
                false,
                AiRouteSource.WORKSPACE,
                null,
                selected.id()
        );
    }

    private StoredAiConnection selectConnection(
            AiPrivacyPolicy policy,
            Map<String, StoredAiConnection> byId,
            List<StoredAiConnection> orderedConnections,
            Map<String, String> routes,
            AiJob.JobType jobType,
            String requestedConnectionId) {

        String routedId = routes != null ? routes.get(jobType.name()) : null;
        if (routedId != null && !routedId.isBlank()) {
            return requireEligibleConnection(byId.get(routedId.trim()), routedId.trim(), policy);
        }

        if (requestedConnectionId != null
                && !requestedConnectionId.isBlank()
                && !DEFAULT_CONNECTION_PLACEHOLDER.equals(requestedConnectionId.trim())) {
            String trimmed = requestedConnectionId.trim();
            return requireEligibleConnection(byId.get(trimmed), trimmed, policy);
        }

        for (StoredAiConnection candidate : orderedConnections) {
            if (!candidate.enabled()) {
                continue;
            }
            if (policy == AiPrivacyPolicy.SELF_HOST_ONLY && candidate.provider().isCloud()) {
                continue;
            }
            return candidate;
        }

        if (policy == AiPrivacyPolicy.SELF_HOST_ONLY) {
            throw AiException.unavailable("No enabled self-hosted AI connection available under SELF_HOST_ONLY privacy policy");
        }
        throw AiException.unavailable("No enabled AI connection configured for workspace");
    }

    private static StoredAiConnection requireEligibleConnection(
            StoredAiConnection connection,
            String connectionId,
            AiPrivacyPolicy policy) {
        if (connection == null) {
            throw AiException.unavailable("Configured AI connection not found: " + connectionId);
        }
        if (!connection.enabled()) {
            throw AiException.unavailable("AI connection is disabled: " + connectionId);
        }
        if (policy == AiPrivacyPolicy.SELF_HOST_ONLY && connection.provider().isCloud()) {
            throw AiException.unavailable("Cloud AI connection '" + connectionId + "' is blocked under SELF_HOST_ONLY privacy policy");
        }
        return connection;
    }

    public record ResolvedAiRoute(
            String connectionId,
            AiProviderType provider,
            String baseUrl,
            String model,
            String apiKey,
            AiPrivacyPolicy privacyPolicy,
            boolean personal,
            AiRouteSource sourceType,
            UUID sourceConnectionId,
            String sourceName
    ) {
        public ResolvedAiRoute(
                String connectionId,
                AiProviderType provider,
                String baseUrl,
                String model,
                String apiKey,
                AiPrivacyPolicy privacyPolicy,
                boolean personal) {
            this(connectionId, provider, baseUrl, model, apiKey, privacyPolicy, personal,
                    personal ? AiRouteSource.PERSONAL : AiRouteSource.WORKSPACE, null, connectionId);
        }

        public boolean isSystem() {
            return sourceType == AiRouteSource.SYSTEM;
        }

        @Override
        public String toString() {
            return "ResolvedAiRoute[connectionId=" + connectionId
                    + ", sourceType=" + sourceType
                    + ", sourceName=" + sourceName
                    + ", provider=" + provider
                    + ", baseUrl=" + baseUrl
                    + ", model=" + model
                    + ", privacyPolicy=" + privacyPolicy
                    + ", apiKeyConfigured=" + (apiKey != null && !apiKey.isBlank()) + "]";
        }
    }
}
