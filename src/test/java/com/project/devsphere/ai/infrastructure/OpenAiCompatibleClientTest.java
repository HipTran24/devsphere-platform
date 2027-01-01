package com.project.devsphere.ai.infrastructure;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.application.AiEndpointValidator;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.ChatPromptMessage;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.CompletionRequest;
import com.project.devsphere.ai.infrastructure.OpenAiCompatibleClient.CompletionResult;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
import com.project.devsphere.sharedkernel.resilience.ResilienceProperties;
import com.sun.net.httpserver.HttpServer;
import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OpenAiCompatibleClientTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private HttpServer server;
    private int port;
    private final AtomicReference<String> lastAuthHeader = new AtomicReference<>();
    private final AtomicReference<String> lastApiKeyHeader = new AtomicReference<>();
    private final AtomicReference<String> lastRequestBody = new AtomicReference<>();
    private volatile int responseStatus = 200;
    private volatile String responseBody = "{\"choices\":[{\"message\":{\"content\":\"{\\\"ok\\\":true}\"}}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}";

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        port = server.getAddress().getPort();
        server.createContext("/v1/chat/completions", exchange -> {
            lastAuthHeader.set(exchange.getRequestHeaders().getFirst("Authorization"));
            lastApiKeyHeader.set(exchange.getRequestHeaders().getFirst("x-api-key"));
            lastRequestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(responseStatus, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.createContext("/api/chat", exchange -> {
            lastAuthHeader.set(exchange.getRequestHeaders().getFirst("Authorization"));
            lastApiKeyHeader.set(exchange.getRequestHeaders().getFirst("x-api-key"));
            lastRequestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(responseStatus, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
    }

    @AfterEach
    void tearDown() {
        if (server != null) {
            server.stop(0);
        }
    }

    private OpenAiCompatibleClient newClient(int maxResponseBytes) {
        AiProperties props = new AiProperties();
        props.setAllowLoopbackSelfHost(true);
        props.setConnectTimeoutMs(2000);
        props.setRequestTimeoutMs(3000);
        props.setMaxResponseBytes(maxResponseBytes);
        return new OpenAiCompatibleClient(props, new AiEndpointValidator(props));
    }

    @Test
    @DisplayName("Sends JSON object response_format, optional Bearer token, and parses usage + content")
    void parsesStructuredCompletionAndOmitsAuthWhenBlank() {
        OpenAiCompatibleClient client = newClient(1024 * 64);

        CompletionResult withAuth = client.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port,
                "qwen-2.5",
                "secret-token",
                List.of(new ChatPromptMessage("user", "ping")),
                0.2d
        ));
        assertThat(withAuth.outputJson()).containsEntry("ok", true);
        assertThat(withAuth.tokensIn()).isEqualTo(10);
        assertThat(withAuth.tokensOut()).isEqualTo(5);
        assertThat(lastAuthHeader.get()).isEqualTo("Bearer secret-token");
        assertThat(lastRequestBody.get()).contains("\"response_format\":{\"type\":\"json_object\"}");

        lastAuthHeader.set("STALE");
        client.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port,
                "qwen-2.5",
                null,
                List.of(new ChatPromptMessage("user", "ping")),
                0.2d
        ));
        assertThat(lastAuthHeader.get()).isNull();
    }

    @Test
    @DisplayName("Enforces bounded response cap, non-2xx status, and malformed JSON -> 503 AI_UNAVAILABLE")
    void enforcesSizeCapAndMapsFailuresTo503() {
        OpenAiCompatibleClient smallCapClient = newClient(1024);

        responseBody = "{\"choices\":[{\"message\":{\"content\":\"" + "x".repeat(2048) + "\"}}]}";
        assertThatThrownBy(() -> smallCapClient.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port,
                "qwen-2.5",
                null,
                List.of(new ChatPromptMessage("user", "big")),
                0.2d
        )))
                .isInstanceOf(AiException.class)
                .satisfies(ex -> {
                    AiException aiEx = (AiException) ex;
                    assertThat(aiEx.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(aiEx.getCode()).isEqualTo("AI_UNAVAILABLE");
                });

        responseStatus = 502;
        responseBody = "{\"error\":\"bad gateway\"}";
        assertThatThrownBy(() -> smallCapClient.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port,
                "qwen-2.5",
                null,
                List.of(new ChatPromptMessage("user", "err")),
                0.2d
        )))
                .isInstanceOf(AiException.class)
                .satisfies(ex -> assertThat(((AiException) ex).getCode()).isEqualTo("AI_UNAVAILABLE"));

        responseStatus = 200;
        responseBody = "{\"choices\":[{\"message\":{\"content\":\"not-json\"}}]}";
        assertThatThrownBy(() -> smallCapClient.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port,
                "qwen-2.5",
                null,
                List.of(new ChatPromptMessage("user", "badjson")),
                0.2d
        )))
                .isInstanceOf(AiException.class)
                .satisfies(ex -> assertThat(((AiException) ex).getCode()).isEqualTo("AI_UNAVAILABLE"));
    }

    @Test
    void buildsDeepSeekAndCustomChatRequests() throws Exception {
        var client = newClient(4096);
        var deepSeek = providerRequest(client, AiProviderType.DEEPSEEK, "deepseek-flash");
        assertThat(deepSeek.getUri()).hasToString("https://api.deepseek.com/v1/chat/completions");
        assertThat(deepSeek.getHeader("Authorization").getValue()).isEqualTo("Bearer fixture-key");
        assertThat(body(deepSeek).at("/thinking/type").asText()).isEqualTo("disabled");
        assertThat(body(deepSeek).at("/response_format/type").asText()).isEqualTo("json_object");

        String endpoint = "https://provider.example/gateway/chat/completions";
        var custom = client.buildRequest(URI.create(endpoint),
                new CompletionRequest(AiProviderType.CUSTOM, endpoint, "custom-model", null,
                        List.of(new ChatPromptMessage("user", "Return JSON")), null));
        assertThat(custom.getUri()).hasToString(endpoint);
        assertThat(custom.getHeader("Authorization")).isNull();
        assertThat(custom.getHeader("x-api-key")).isNull();
        assertThat(body(custom).at("/model").asText()).isEqualTo("custom-model");
    }

    @Test
    void supportsOllamaApiChatAlongsideOpenAiCompatibleEndpoints() throws Exception {
        var client = newClient(4096);
        for (AiProviderType type : List.of(AiProviderType.VLLM_SELF_HOST, AiProviderType.CUSTOM)) {
            String endpoint = "https://ollama.example/proxy/api/chat";
            var post = client.buildRequest(URI.create(endpoint),
                    new CompletionRequest(type, endpoint, "qwen3.5:4b-q4_K_M", "fixture-key",
                            List.of(new ChatPromptMessage("user", "Return JSON")), 0.1d));
            assertThat(post.getUri()).hasToString(endpoint);
            assertThat(post.getHeader("Authorization").getValue()).isEqualTo("Bearer fixture-key");
            assertThat(post.getHeader("x-api-key").getValue()).isEqualTo("fixture-key");
            var reqBody = body(post);
            assertThat(reqBody.at("/model").asText()).isEqualTo("qwen3.5:4b-q4_K_M");
            assertThat(reqBody.at("/stream").asBoolean(true)).isFalse();
            assertThat(reqBody.at("/think").asBoolean(true)).isFalse();
            assertThat(reqBody.at("/format").asText()).isEqualTo("json");
            assertThat(reqBody.at("/options/temperature").asDouble()).isEqualTo(0.1d);
            assertThat(reqBody.has("response_format")).isFalse();
        }

        // End-to-end call against local /api/chat mock returning Ollama JSON schema.
        responseBody = "{\"model\":\"qwen3.5:4b-q4_K_M\",\"message\":{\"role\":\"assistant\",\"content\":\"{\\\"ok\\\":true}\"},\"done\":true,\"prompt_eval_count\":12,\"eval_count\":4}";
        CompletionResult ollamaResult = client.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port + "/api/chat",
                "qwen3.5:4b-q4_K_M",
                "secret-token",
                List.of(new ChatPromptMessage("user", "ping")),
                0.0d
        ));
        assertThat(ollamaResult.outputJson()).containsEntry("ok", true);
        assertThat(ollamaResult.tokensIn()).isEqualTo(12);
        assertThat(ollamaResult.tokensOut()).isEqualTo(4);
        assertThat(lastAuthHeader.get()).isEqualTo("Bearer secret-token");
        assertThat(lastApiKeyHeader.get()).isEqualTo("secret-token");
        assertThat(lastRequestBody.get()).contains("\"format\":\"json\"", "\"stream\":false", "\"think\":false");

        // Blank API key omits both auth headers.
        lastAuthHeader.set("STALE");
        lastApiKeyHeader.set("STALE");
        client.chatCompletion(new CompletionRequest(
                AiProviderType.VLLM_SELF_HOST,
                "http://127.0.0.1:" + port + "/api/chat",
                "qwen3.5:4b-q4_K_M",
                null,
                List.of(new ChatPromptMessage("user", "ping")),
                0.0d
        ));
        assertThat(lastAuthHeader.get()).isNull();
        assertThat(lastApiKeyHeader.get()).isNull();

        // Still accepts OpenAI choices response schema when returned by an endpoint.
        assertResult(client, AiProviderType.VLLM_SELF_HOST,
                "{\"choices\":[{\"message\":{\"content\":\"{\\\"ok\\\":true}\"}}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}");
    }

    @Test
    void usesResponsesApiAndExtractsAssistantTextAndUsage() throws Exception {
        var client = newClient(4096);
        var post = providerRequest(client, AiProviderType.CODEX, "gpt-5.3-codex");
        var body = body(post);
        assertThat(post.getUri()).hasToString("https://api.openai.com/v1/responses");
        assertThat(post.getHeader("Authorization").getValue()).isEqualTo("Bearer fixture-key");
        assertThat(body.at("/input/0/role").asText()).isEqualTo("user");
        assertThat(body.at("/instructions").asText()).contains("Follow the schema", "JSON object");
        assertThat(body.at("/text/format/type").asText()).isEqualTo("json_object");
        assertThat(body.at("/store").asBoolean(true)).isFalse();
        assertThat(body.has("temperature")).isFalse();
        assertResult(client, AiProviderType.CODEX, """
                {"status":"completed","output":[{"type":"reasoning"},
                 {"type":"message","content":[{"type":"output_text","text":"{\\"ok\\":"},
                                                {"type":"output_text","text":"true}"}]}],
                 "usage":{"input_tokens":10,"output_tokens":5}}
                """);
        assertThatThrownBy(() -> client.parseCompletionResponse(AiProviderType.CODEX, """
                {"status":"incomplete","output":[{"type":"message","content":[
                    {"type":"output_text","text":"{\\"ok\\":true}"}]}]}
                """.getBytes(StandardCharsets.UTF_8))).isInstanceOf(AiException.class).hasMessageContaining("complete");
    }

    @Test
    void usesGeminiGenerateContentAndExtractsCandidateTextAndUsage() throws Exception {
        var client = newClient(4096);
        var post = providerRequest(client, AiProviderType.GEMINI, "models/gemini-2.5-flash");
        var body = body(post);
        assertThat(post.getUri()).hasToString("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
        assertThat(post.getHeader("x-goog-api-key").getValue()).isEqualTo("fixture-key");
        assertThat(post.getHeader("Authorization")).isNull();
        assertThat(body.at("/systemInstruction/parts/0/text").asText()).contains("Follow the schema");
        assertThat(body.at("/contents/1/role").asText()).isEqualTo("model");
        assertThat(body.at("/generationConfig/responseMimeType").asText()).isEqualTo("application/json");
        assertThatThrownBy(() -> providerRequest(client, AiProviderType.GEMINI, "models/name?key=fixture"))
                .isInstanceOf(AiException.class).hasMessage("Gemini model must be a valid model ID");
        assertResult(client, AiProviderType.GEMINI, """
                {"candidates":[{"content":{"parts":[{"thought":true,"text":"hidden"},
                    {"text":"{\\"ok\\":true}"}]}}],
                 "usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":3,"thoughtsTokenCount":2}}
                """);
    }

    @Test
    void usesClaudeMessagesAndExtractsTextAndCacheUsage() throws Exception {
        var client = newClient(4096);
        var post = providerRequest(client, AiProviderType.CLAUDE, "claude-sonnet-4-6");
        var body = body(post);
        assertThat(post.getUri()).hasToString("https://api.anthropic.com/v1/messages");
        assertThat(post.getHeader("x-api-key").getValue()).isEqualTo("fixture-key");
        assertThat(post.getHeader("anthropic-version").getValue()).isEqualTo("2023-06-01");
        assertThat(post.getHeader("Authorization")).isNull();
        assertThat(body.at("/max_tokens").asInt()).isPositive();
        assertThat(body.at("/system").asText()).contains("Follow the schema", "JSON object");
        assertThat(body.at("/messages/0/role").asText()).isEqualTo("user");
        assertResult(client, AiProviderType.CLAUDE, """
                {"content":[{"type":"thinking","thinking":"hidden"},
                 {"type":"text","text":"```json\\n{\\"ok\\":true}\\n```"}],
                 "usage":{"input_tokens":4,"cache_creation_input_tokens":3,"cache_read_input_tokens":3,"output_tokens":5}}
                """);
    }

    @Test
    void probeAndPersonalExecutionBypassOpenWorkspaceBreaker() {
        var resilience = new ResilienceProperties();
        resilience.getAi().setFailureThreshold(1);
        var registry = new IntegrationCircuitBreakerRegistry(resilience);
        var breaker = registry.get(IntegrationCircuitBreakerRegistry.AI);
        breaker.recordFailure(breaker.tryAcquire(), 0);
        var client = new OpenAiCompatibleClient(new AiProperties(), new AiEndpointValidator(true), objectMapper, registry);
        var request = new CompletionRequest(AiProviderType.VLLM_SELF_HOST, "http://127.0.0.1:" + port,
                "local-model", null, List.of(new ChatPromptMessage("user", "Return JSON")), null);
        assertThatThrownBy(() -> client.chatCompletion(request)).hasMessageContaining("circuit breaker is OPEN");
        assertThat(client.probe(request, true).outputJson()).containsEntry("ok", true);
        assertThat(client.chatCompletion(request, true).outputJson()).containsEntry("ok", true);
        assertThat(breaker.snapshot().state()).isEqualTo(IntegrationCircuitBreaker.State.OPEN);
        assertThat(breaker.snapshot().totalSuccesses()).isZero();
    }

    @Test
    void connectionResolverEnforcesPrivateAddressPolicyAfterUrlValidation() {
        // Pass the textual URI check to exercise the independent address check at socket creation.
        var validator = new AiEndpointValidator(true) {
            @Override
            public URI validate(String rawBaseUrl, AiProviderType provider) {
                return URI.create(rawBaseUrl);
            }
        };
        var client = new OpenAiCompatibleClient(new AiProperties(), validator, objectMapper);
        var request = new CompletionRequest(AiProviderType.CUSTOM, "https://localhost:" + port,
                "custom-model", null, List.of(new ChatPromptMessage("user", "Return JSON")), null);
        assertThatThrownBy(() -> client.probe(request)).hasMessageContaining("forbidden network address");
    }

    private HttpPost providerRequest(OpenAiCompatibleClient client, AiProviderType provider, String model) {
        String url = provider.officialBaseUrl();
        return client.buildRequest(URI.create(url), new CompletionRequest(provider, url, model, "fixture-key", List.of(
                new ChatPromptMessage("system", "Follow the schema"), new ChatPromptMessage("user", "Start"),
                new ChatPromptMessage("assistant", "Understood"), new ChatPromptMessage("user", "Finish")), 0.2));
    }

    private JsonNode body(HttpPost post) throws IOException {
        try (var input = post.getEntity().getContent()) {
            return objectMapper.readTree(input);
        }
    }

    private void assertResult(OpenAiCompatibleClient client, AiProviderType provider, String response) {
        CompletionResult result = client.parseCompletionResponse(provider, response.getBytes(StandardCharsets.UTF_8));
        assertThat(result.outputJson()).containsEntry("ok", true);
        assertThat(result.tokensIn()).isEqualTo(10);
        assertThat(result.tokensOut()).isEqualTo(5);
    }
}
