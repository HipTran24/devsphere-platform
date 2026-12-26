export const providers = {
    DEEPSEEK: {
        label: "DeepSeek",
        model: "deepseek-chat",
        models: ["deepseek-chat", "deepseek-reasoner"],
        baseUrl: "https://api.deepseek.com/v1",
    },
    CODEX: {
        label: "Codex (OpenAI)",
        model: "gpt-4.1",
        models: ["gpt-4.1", "gpt-4o", "o4-mini", "gpt-5.3-codex"],
        baseUrl: "https://api.openai.com/v1",
    },
    GEMINI: {
        label: "Google Gemini",
        model: "gemini-2.5-flash",
        models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    },
    CLAUDE: {
        label: "Claude",
        model: "claude-sonnet-4-20250514",
        models: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
        baseUrl: "https://api.anthropic.com/v1",
    },
    CUSTOM: { label: "Custom OpenAI-compatible", model: "", models: [], baseUrl: "" },
    VLLM_SELF_HOST: { label: "Self-hosted (vLLM)", model: "", models: [], baseUrl: "" },
};

export function isProviderAllowed(provider, policy) {
    return Boolean(providers[provider] && policy?.enabled?.[provider] &&
        (!policy.officialOnly || providers[provider].baseUrl));
}

export function modelsForProvider(provider, policy) {
    const preset = providers[provider];
    if (!preset) return [];
    const configured = policy?.models?.[provider];
    if (Array.isArray(configured)) {
        return configured.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean);
    }
    return preset.models ?? (preset.model ? [preset.model] : []);
}

export function defaultModelForProvider(provider, policy) {
    const list = modelsForProvider(provider, policy);
    if (list.length > 0) return list[0];
    return Array.isArray(policy?.models?.[provider]) ? "" : (providers[provider]?.model ?? "");
}
