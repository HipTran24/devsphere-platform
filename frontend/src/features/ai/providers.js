export const providers = {
    DEEPSEEK: {
        label: "DeepSeek",
        model: "deepseek-chat",
        models: [
            "deepseek-coder",
            "deepseek-v2.5",
            "deepseek-flash",
            "deepseek-v3",
            "deepseek-r1",
            "deepseek-chat",
            "deepseek-reasoner",
        ],
        baseUrl: "https://api.deepseek.com/v1",
    },
    CODEX: {
        label: "Codex (OpenAI)",
        model: "gpt-4.1",
        models: [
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
            "gpt-5.3-codex",
        ],
        baseUrl: "https://api.openai.com/v1",
    },
    GEMINI: {
        label: "Google Gemini",
        model: "gemini-2.5-flash",
        models: [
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
            "gemini-3.1-pro-preview",
        ],
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    },
    CLAUDE: {
        label: "Claude",
        model: "claude-sonnet-4-20250514",
        models: [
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
            "claude-opus-4-6",
        ],
        baseUrl: "https://api.anthropic.com/v1",
    },
    CUSTOM: {
        label: "Custom OpenAI-compatible",
        model: "",
        models: [],
        baseUrl: "",
    },
    VLLM_SELF_HOST: {
        label: "Self-hosted (vLLM)",
        model: "",
        models: [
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
            "Qwen/Qwen3-Coder-30B-A3B-Instruct",
        ],
        baseUrl: "",
    },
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
    const preset = providers[provider];
    if (!preset || !preset.model) return "";
    const list = modelsForProvider(provider, policy);
    if (list.includes(preset.model)) return preset.model;
    if (list.length > 0) return list[list.length - 1];
    return Array.isArray(policy?.models?.[provider]) ? "" : preset.model;
}
