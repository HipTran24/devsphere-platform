package com.project.devsphere.ai.application;

import com.project.devsphere.ai.api.dto.AiConnectionInput;
import com.project.devsphere.ai.api.dto.AiWorkspaceConfigResponse;
import com.project.devsphere.ai.api.dto.UpdateAiConnectionsRequest;
import com.project.devsphere.ai.api.dto.UpdateAiRoutesRequest;
import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.domain.AiPrivacyPolicy;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.ChatPromptMessage;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.CompletionRequest;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

@Service
public class DeepSeekSetupService {
    static final String ID = "deepseek-flash";
    static final String BASE = "https://api.deepseek.com";

    private final AccessPolicy access;
    private final AiConnectionConfigService config;
    private final AiSecretCipher cipher;
    private final OpenAiCompatibleClient client;
    private final TransactionTemplate tx;

    public DeepSeekSetupService(AccessPolicy access, AiConnectionConfigService config, AiSecretCipher cipher,
                                OpenAiCompatibleClient client, TransactionTemplate tx) {
        this.access = access;
        this.config = config;
        this.cipher = cipher;
        this.client = client;
        this.tx = tx;
    }

    private AiConnectionConfigService.WorkspaceAiConfigRecord allowed(UUID workspaceId, boolean lock) {
        config.requireAllowed(AiProviderType.OPENAI, BASE);
        var current = config.loadConfigRecord(workspaceId, lock);
        if (current.privacyPolicy() == AiPrivacyPolicy.SELF_HOST_ONLY) {
            throw AiException.accessDenied("Cloud AI is disabled for this workspace.");
        }
        return current;
    }

    public void test(SessionService.Principal principal, UUID workspaceId) {
        access.requireWorkspaceOwner(principal, workspaceId);
        var connection = allowed(workspaceId, false).connections().stream()
                .filter(c -> ID.equals(c.id()) && c.enabled() && BASE.equals(c.baseUrl())
                        && ID.equals(c.model()) && c.provider() == AiProviderType.OPENAI)
                .findFirst().orElseThrow(() -> AiException.invalidInput("Configure DeepSeek first."));
        probe(cipher.decrypt(connection.encryptedCredential()));
    }

    public AiWorkspaceConfigResponse connect(SessionService.Principal principal, UUID workspaceId, String key) {
        access.requireWorkspaceOwner(principal, workspaceId);
        allowed(workspaceId, false);
        // Never hold a database connection while waiting for the provider.
        probe(key);
        return tx.execute(status -> {
            var current = allowed(workspaceId, true);
            var inputs = new ArrayList<AiConnectionInput>();
            for (var c : current.connections()) {
                if (!ID.equals(c.id())) {
                    inputs.add(new AiConnectionInput(c.id(), c.provider().name(), c.baseUrl(), c.model(), c.enabled(), null));
                } else if (!BASE.equals(c.baseUrl()) || !ID.equals(c.model()) || c.provider() != AiProviderType.OPENAI) {
                    throw AiException.conflict("AI_CONNECTION_CONFLICT", "The DeepSeek connection ID is already in use.");
                }
            }
            inputs.add(new AiConnectionInput(ID, AiProviderType.OPENAI.name(), BASE, ID, true, key.trim()));
            config.updateConnections(principal, workspaceId, new UpdateAiConnectionsRequest(inputs));
            var routes = new LinkedHashMap<String, String>();
            for (var task : AiJob.JobType.values()) routes.put(task.name(), ID);
            return config.updateRoutes(principal, workspaceId, new UpdateAiRoutesRequest(routes));
        });
    }

    private void probe(String key) {
        if (key == null || !key.trim().matches("sk-[a-zA-Z0-9_-]{16,150}")) {
            throw AiException.invalidInput("Enter a valid DeepSeek API key.");
        }
        var result = client.probe(new CompletionRequest(AiProviderType.OPENAI, BASE, ID, key.trim(),
                List.of(new ChatPromptMessage("user", "Return this JSON object only: {\"ready\":true}")), 0.0));
        if (!Boolean.TRUE.equals(result.outputJson().get("ready"))) {
            throw AiException.unavailable("DeepSeek did not confirm the connection.");
        }
    }
}
