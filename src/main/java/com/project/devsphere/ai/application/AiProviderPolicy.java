package com.project.devsphere.ai.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class AiProviderPolicy {
    private static final List<String> PROVIDERS = List.of(
            "DEEPSEEK", "CODEX", "GEMINI", "CLAUDE", "CUSTOM", "VLLM_SELF_HOST");
    private static final Set<String> OPTIONS = Set.copyOf(PROVIDERS);
    private static final int MAX_MODELS_PER_PROVIDER = 100;
    private static final int MAX_MODEL_LENGTH = 140;

    public static final Map<String, List<String>> DEFAULT_MODELS = defaultModels();

    public record Policy(Boolean officialOnly, Map<String, Boolean> enabled, Map<String, List<String>> models) {
        public Policy(Boolean officialOnly, Map<String, Boolean> enabled) {
            this(officialOnly, enabled, DEFAULT_MODELS);
        }
    }

    private static final Policy DEFAULT = new Policy(false, Map.of(
            "DEEPSEEK", true, "CODEX", true,
            "GEMINI", true, "CLAUDE", true,
            "CUSTOM", true, "VLLM_SELF_HOST", true), DEFAULT_MODELS);

    private final JdbcTemplate jdbc;
    private final AccessPolicy access;
    private final ObjectMapper mapper = new ObjectMapper();

    public AiProviderPolicy(JdbcTemplate jdbc, AccessPolicy access) {
        this.jdbc = jdbc;
        this.access = access;
    }

    private static Map<String, List<String>> defaultModels() {
        var map = new LinkedHashMap<String, List<String>>();
        map.put("DEEPSEEK", List.of(
                "deepseek-coder",
                "deepseek-v2.5",
                "deepseek-flash",
                "deepseek-v3",
                "deepseek-r1",
                "deepseek-chat",
                "deepseek-reasoner"
        ));
        map.put("CODEX", List.of(
                "gpt-3.5-turbo",
                "gpt-4",
                "gpt-4-turbo",
                "gpt-4o-mini",
                "gpt-4o",
                "o1-mini",
                "o1",
                "o3-mini",
                "gpt-4.1-nano",
                "gpt-4.1-mini",
                "gpt-4.1",
                "o3",
                "o3-pro",
                "o4-mini",
                "codex-mini-latest",
                "gpt-5-nano",
                "gpt-5-mini",
                "gpt-5",
                "gpt-5.1",
                "gpt-5.1-codex-mini",
                "gpt-5.1-codex",
                "gpt-5.2",
                "gpt-5.2-codex",
                "gpt-5.3-codex"
        ));
        map.put("GEMINI", List.of(
                "gemini-1.5-flash-8b",
                "gemini-1.5-flash",
                "gemini-1.5-pro",
                "gemini-2.0-flash-lite",
                "gemini-2.0-flash",
                "gemini-2.5-flash-lite",
                "gemini-2.5-flash",
                "gemini-2.5-pro",
                "gemini-3-flash-preview",
                "gemini-3-pro-preview",
                "gemini-3.1-pro-preview"
        ));
        map.put("CLAUDE", List.of(
                "claude-3-haiku-20240307",
                "claude-3-sonnet-20240229",
                "claude-3-opus-20240229",
                "claude-3-5-haiku-20241022",
                "claude-3-5-haiku-latest",
                "claude-3-5-sonnet-20241022",
                "claude-3-5-sonnet-latest",
                "claude-3-7-sonnet-20250219",
                "claude-3-7-sonnet-latest",
                "claude-sonnet-4-20250514",
                "claude-opus-4-20250514",
                "claude-opus-4-1-20250805",
                "claude-haiku-4-5-20251001",
                "claude-sonnet-4-5-20250929",
                "claude-opus-4-5-20251101",
                "claude-sonnet-4-6",
                "claude-opus-4-6"
        ));
        map.put("CUSTOM", List.of());
        map.put("VLLM_SELF_HOST", List.of(
                "mistralai/Mistral-7B-Instruct-v0.3",
                "meta-llama/Llama-3.1-8B-Instruct",
                "meta-llama/Llama-3.1-70B-Instruct",
                "Qwen/Qwen2.5-Coder-7B-Instruct",
                "Qwen/Qwen2.5-Coder-32B-Instruct",
                "meta-llama/Llama-3.3-70B-Instruct",
                "deepseek-ai/DeepSeek-R1-Distill-Qwen-32B",
                "mistralai/Mistral-Small-24B-Instruct-2501",
                "google/gemma-3-27b-it",
                "Qwen/Qwen3-32B",
                "Qwen/Qwen3-Coder-30B-A3B-Instruct"
        ));
        return Collections.unmodifiableMap(map);
    }

    public Policy current() {
        return jdbc.query("SELECT * FROM ai_provider_policy WHERE singleton", (rs, row) ->
                new Policy(rs.getBoolean("official_only"), Map.of(
                        "DEEPSEEK", rs.getBoolean("deepseek"), "CODEX", rs.getBoolean("codex"),
                        "GEMINI", rs.getBoolean("gemini"), "CLAUDE", rs.getBoolean("claude"),
                        "CUSTOM", rs.getBoolean("custom"), "VLLM_SELF_HOST", rs.getBoolean("self_host")),
                        parseModels(rs.getString("models"))))
                .stream().findFirst().orElse(DEFAULT);
    }

    public Policy update(SessionService.Principal principal, Policy policy) {
        access.requireSystemAdmin(principal);
        if (policy == null || policy.officialOnly() == null || policy.enabled() == null
                || !OPTIONS.equals(policy.enabled().keySet())
                || policy.enabled().values().stream().anyMatch(Objects::isNull)) {
            throw AiException.invalidInput("Set the official provider policy and all six provider switches.");
        }
        var existingModels = current().models();
        var normalizedModels = normalizeModels(policy.models(), existingModels);
        String modelsJson;
        try {
            modelsJson = mapper.writeValueAsString(normalizedModels);
        } catch (JsonProcessingException ex) {
            throw AiException.invalidInput("Could not serialize AI provider model catalog.");
        }
        var enabled = policy.enabled();
        jdbc.update("""
                INSERT INTO ai_provider_policy(official_only,deepseek,codex,gemini,claude,custom,self_host,models,updated_by)
                VALUES (?,?,?,?,?,?,?,CAST(? AS jsonb),?)
                ON CONFLICT (singleton) DO UPDATE SET official_only=excluded.official_only,
                  deepseek=excluded.deepseek,codex=excluded.codex,gemini=excluded.gemini,claude=excluded.claude,
                  custom=excluded.custom,self_host=excluded.self_host,models=excluded.models,
                  updated_by=excluded.updated_by,updated_at=now()
                """, policy.officialOnly(), enabled.get("DEEPSEEK"), enabled.get("CODEX"), enabled.get("GEMINI"),
                enabled.get("CLAUDE"), enabled.get("CUSTOM"), enabled.get("VLLM_SELF_HOST"), modelsJson, principal.userId());
        return new Policy(policy.officialOnly(), Map.copyOf(enabled), normalizedModels);
    }

    private Map<String, List<String>> parseModels(String json) {
        Map<String, List<String>> stored = Map.of();
        if (json != null && !json.isBlank()) {
            try {
                Map<String, List<String>> parsed = mapper.readValue(json, new TypeReference<>() {});
                if (parsed != null) {
                    stored = parsed;
                }
            } catch (JsonProcessingException ignored) {
                stored = Map.of();
            }
        }
        var resolved = new LinkedHashMap<String, List<String>>();
        for (String provider : PROVIDERS) {
            if (stored.containsKey(provider) && stored.get(provider) != null) {
                var clean = new ArrayList<String>();
                for (String item : stored.get(provider)) {
                    if (item != null && !item.isBlank()) {
                        clean.add(item.strip());
                    }
                }
                resolved.put(provider, List.copyOf(clean));
            } else {
                resolved.put(provider, DEFAULT_MODELS.get(provider));
            }
        }
        return Collections.unmodifiableMap(resolved);
    }

    private static Map<String, List<String>> normalizeModels(
            Map<String, List<String>> requested,
            Map<String, List<String>> fallback) {
        if (requested == null) {
            return fallback != null ? fallback : DEFAULT_MODELS;
        }
        for (String key : requested.keySet()) {
            if (key == null || !OPTIONS.contains(key)) {
                throw AiException.invalidInput("Unknown AI provider in model catalog.");
            }
        }
        var normalized = new LinkedHashMap<String, List<String>>();
        for (String provider : PROVIDERS) {
            if (!requested.containsKey(provider)) {
                normalized.put(provider, (fallback != null && fallback.containsKey(provider))
                        ? fallback.get(provider)
                        : DEFAULT_MODELS.get(provider));
                continue;
            }
            List<String> rawList = requested.get(provider);
            if (rawList == null || rawList.size() > MAX_MODELS_PER_PROVIDER) {
                throw AiException.invalidInput("Each provider supports up to " + MAX_MODELS_PER_PROVIDER + " suggested models.");
            }
            var deduped = new LinkedHashSet<String>();
            for (String rawModel : rawList) {
                if (rawModel == null) {
                    throw AiException.invalidInput("Model ID must not be blank.");
                }
                String model = rawModel.strip();
                if (model.isEmpty() || model.length() > MAX_MODEL_LENGTH
                        || model.chars().anyMatch(Character::isISOControl)) {
                    throw AiException.invalidInput("Enter a valid model ID (1 to 140 characters).");
                }
                if ("GEMINI".equals(provider)) {
                    String geminiId = model.startsWith("models/") ? model.substring("models/".length()) : model;
                    if (!geminiId.matches("[a-zA-Z0-9][a-zA-Z0-9._-]*")) {
                        throw AiException.invalidInput("Gemini model must be a valid model ID.");
                    }
                }
                deduped.add(model);
            }
            normalized.put(provider, List.copyOf(deduped));
        }
        return Collections.unmodifiableMap(normalized);
    }

    public void requireAllowed(AiProviderType provider, String baseUrl) {
        if (!allowed(current(), provider, baseUrl)) {
            throw new AiException(org.springframework.http.HttpStatus.FORBIDDEN, "AI_PROVIDER_BLOCKED",
                    "This AI provider is disabled by the system administrator.");
        }
    }

    // Old workspace connections stored both DeepSeek and OpenAI-compatible URLs as OPENAI.
    // Grant official status only to the exact known bases, never to a display name or arbitrary proxy.
    static boolean allowed(Policy policy, AiProviderType provider, String baseUrl) {
        URI uri = URI.create(baseUrl);
        String host = uri.getHost().toLowerCase(Locale.ROOT).replaceFirst("[.]$", "");
        AiProviderType official = switch (host) {
            case "api.deepseek.com" -> AiProviderType.DEEPSEEK;
            case "api.openai.com" -> AiProviderType.CODEX;
            case "generativelanguage.googleapis.com" -> AiProviderType.GEMINI;
            case "api.anthropic.com" -> AiProviderType.CLAUDE;
            default -> null;
        };
        if (provider == AiProviderType.OPENAI) {
            boolean standard = (official == AiProviderType.DEEPSEEK || official == AiProviderType.CODEX)
                    && ("https://" + host).equals(baseUrl.replaceFirst("/v1$", ""));
            provider = standard ? official : AiProviderType.CUSTOM;
        }
        if (official != null && official != provider) return false;
        if (provider.officialBaseUrl() == null && policy.officialOnly()) return false;
        return Boolean.TRUE.equals(policy.enabled().get(provider.name()));
    }
}
