package com.project.devsphere.ai.domain;

import com.project.devsphere.ai.application.AiException;

import java.util.Arrays;
import java.util.Locale;
import java.util.stream.Collectors;

/** Supported AI connection provider types stored in {@code workspaces.ai_connections}. */
public enum AiProviderType {
    OPENAI(null),
    VLLM_SELF_HOST(null),
    DEEPSEEK("https://api.deepseek.com/v1"),
    CODEX("https://api.openai.com/v1"),
    GEMINI("https://generativelanguage.googleapis.com/v1beta"),
    CLAUDE("https://api.anthropic.com/v1"),
    CUSTOM(null);

    private final String officialBaseUrl;

    AiProviderType(String officialBaseUrl) {
        this.officialBaseUrl = officialBaseUrl;
    }

    public String officialBaseUrl() {
        return officialBaseUrl;
    }

    public boolean isCloud() {
        return this != VLLM_SELF_HOST;
    }

    public static AiProviderType parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw AiException.invalidInput("provider must not be blank");
        }
        try {
            return AiProviderType.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            String allowed = Arrays.stream(values()).map(Enum::name).collect(Collectors.joining(", "));
            throw AiException.invalidInput("Unsupported AI provider. Allowed: " + allowed);
        }
    }
}
