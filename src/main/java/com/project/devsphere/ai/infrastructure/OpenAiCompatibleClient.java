package com.project.devsphere.ai.infrastructure;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.ai.application.AiEndpointValidator;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.AiProviderPolicy;
import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
import com.project.devsphere.sharedkernel.security.OutboundIpPolicy;
import jakarta.annotation.PreDestroy;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.client5.http.SchemePortResolver;
import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.DefaultHttpClientConnectionOperator;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.client5.http.io.HttpClientConnectionOperator;
import org.apache.hc.client5.http.ssl.TlsSocketStrategy;
import org.apache.hc.core5.http.ContentType;
import org.apache.hc.core5.http.HttpEntity;
import org.apache.hc.core5.http.config.RegistryBuilder;
import org.apache.hc.core5.http.io.SocketConfig;
import org.apache.hc.core5.http.io.entity.StringEntity;
import org.apache.hc.core5.io.CloseMode;
import org.apache.hc.core5.util.Timeout;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

/**
 * Executes structured completions using each provider's HTTP API. The connection manager validates
 * the addresses it will connect to and never follows redirects or uses an ambient proxy.
 */
@Component
public class OpenAiCompatibleClient {

    private static final Logger log = LoggerFactory.getLogger(OpenAiCompatibleClient.class);
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};
    private static final String JSON_INSTRUCTION = "Return exactly one JSON object as the entire response.";
    private static final int CLAUDE_MAX_OUTPUT_TOKENS = 8192;

    private final AiProperties aiProperties;
    private final AiEndpointValidator endpointValidator;
    private final ObjectMapper objectMapper;
    private final CloseableHttpClient publicClient;
    private final CloseableHttpClient personalPublicClient;
    private final CloseableHttpClient workspaceSelfHostedClient;
    private final CloseableHttpClient personalSelfHostedClient;
    private final IntegrationCircuitBreaker circuitBreaker;
    private final AiProviderPolicy providerPolicy;

    public OpenAiCompatibleClient(AiProperties aiProperties, AiEndpointValidator endpointValidator) {
        this(aiProperties, endpointValidator, null, null);
    }

    public OpenAiCompatibleClient(
            AiProperties aiProperties,
            AiEndpointValidator endpointValidator,
            ObjectMapper objectMapper) {
        this(aiProperties, endpointValidator, objectMapper, null);
    }

    public OpenAiCompatibleClient(
            AiProperties aiProperties,
            AiEndpointValidator endpointValidator,
            ObjectMapper objectMapper,
            IntegrationCircuitBreakerRegistry circuitBreakerRegistry) {
        this(aiProperties, endpointValidator, objectMapper, circuitBreakerRegistry, null);
    }

    @Autowired
    public OpenAiCompatibleClient(
            AiProperties aiProperties,
            AiEndpointValidator endpointValidator,
            @Autowired(required = false) ObjectMapper objectMapper,
            @Autowired(required = false) IntegrationCircuitBreakerRegistry circuitBreakerRegistry,
            AiProviderPolicy providerPolicy) {
        this.aiProperties = Objects.requireNonNull(aiProperties, "aiProperties must not be null");
        this.endpointValidator = Objects.requireNonNull(endpointValidator, "endpointValidator must not be null");
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper().findAndRegisterModules();
        this.circuitBreaker = circuitBreakerRegistry != null
                ? circuitBreakerRegistry.get(IntegrationCircuitBreakerRegistry.AI)
                : null;
        this.providerPolicy = providerPolicy;
        this.publicClient = newHttpClient(AiProviderType.CUSTOM, false);
        this.personalPublicClient = newHttpClient(AiProviderType.CUSTOM, true);
        this.workspaceSelfHostedClient = newHttpClient(AiProviderType.VLLM_SELF_HOST, false);
        this.personalSelfHostedClient = newHttpClient(AiProviderType.VLLM_SELF_HOST, true);
    }

    private CloseableHttpClient newHttpClient(AiProviderType provider, boolean personal) {
        Timeout connectTimeout = Timeout.ofMilliseconds(Math.max(100L, aiProperties.getConnectTimeoutMs()));
        Timeout responseTimeout = Timeout.ofMilliseconds(Math.max(500L, aiProperties.getRequestTimeoutMs()));
        var connectionManager = new PoolingHttpClientConnectionManagerBuilder() {
            @Override
            protected HttpClientConnectionOperator createConnectionOperator(
                    SchemePortResolver ports, DnsResolver dns, TlsSocketStrategy tls) {
                return new DefaultHttpClientConnectionOperator(ignored -> new Socket(Proxy.NO_PROXY), ports, dns,
                        RegistryBuilder.<TlsSocketStrategy>create().register("https", tls).build());
            }
        }
                .setDnsResolver(new ValidatingDnsResolver(provider, endpointValidator.isLoopbackSelfHostAllowed(), personal))
                .setDefaultConnectionConfig(ConnectionConfig.custom().setConnectTimeout(connectTimeout).build())
                .setDefaultSocketConfig(SocketConfig.custom().setSoTimeout(responseTimeout).build())
                .build();
        return HttpClients.custom()
                .setConnectionManager(connectionManager)
                .setDefaultRequestConfig(RequestConfig.custom()
                        .setConnectionRequestTimeout(responseTimeout)
                        .setResponseTimeout(responseTimeout)
                        .build())
                .disableAutomaticRetries()
                .disableCookieManagement()
                .disableContentCompression()
                .disableRedirectHandling()
                .build();
    }

    @PreDestroy
    void close() {
        publicClient.close(CloseMode.IMMEDIATE);
        personalPublicClient.close(CloseMode.IMMEDIATE);
        workspaceSelfHostedClient.close(CloseMode.IMMEDIATE);
        personalSelfHostedClient.close(CloseMode.IMMEDIATE);
    }

    public HttpClient.Redirect redirectPolicy() {
        return HttpClient.Redirect.NEVER;
    }

    public CompletionResult chatCompletion(CompletionRequest request) {
        return chatCompletion(request, false);
    }

    public CompletionResult chatCompletion(CompletionRequest request, boolean personal) {
        return executeCompletion(request, personal, !personal);
    }

    public CompletionResult probe(CompletionRequest request) {
        return probe(request, false);
    }

    public CompletionResult probe(CompletionRequest request, boolean personal) {
        return executeCompletion(request, personal, false);
    }

    private CompletionResult executeCompletion(CompletionRequest request, boolean personal, boolean useCircuitBreaker) {
        if (request == null) {
            throw AiException.invalidInput("CompletionRequest must not be null");
        }
        AiProviderType provider = request.provider();
        URI base = personal ? endpointValidator.validatePersonal(request.baseUrl(), provider)
                : endpointValidator.validate(request.baseUrl(), provider);
        HttpPost post = buildRequest(base, request);
        if (providerPolicy != null) {
            providerPolicy.requireAllowed(provider, base.toString());
        }
        CloseableHttpClient client = httpClient(provider, personal);
        var permit = useCircuitBreaker && circuitBreaker != null ? circuitBreaker.tryAcquire() : null;
        if (permit != null && !permit.isAllowed()) {
            throw AiException.unavailable("AI provider circuit breaker is OPEN");
        }
        long callStartNanos = System.nanoTime();
        byte[] responseBytes;
        try {
            if (Thread.currentThread().isInterrupted()) {
                throw AiException.unavailable("AI provider request interrupted");
            }
            responseBytes = client.execute(post, response -> {
                int statusCode = response.getCode();
                if (statusCode < 200 || statusCode >= 300) {
                    if (statusCode == 429 || statusCode >= 500) {
                        recordAiFailure(permit, callStartNanos);
                    }
                    log.warn("AI provider {} returned HTTP {}", provider, statusCode);
                    throw AiException.unavailable("AI provider returned HTTP " + statusCode);
                }
                return readResponseEntity(response.getEntity());
            });
            recordAiSuccess(permit, callStartNanos);
        } catch (SocketTimeoutException ex) {
            recordAiFailure(permit, callStartNanos);
            log.warn("AI provider request timed out for {}", provider);
            throw AiException.unavailable("AI provider request timed out");
        } catch (ForbiddenAddressException ex) {
            throw AiException.unavailable("AI provider resolved to a forbidden network address");
        } catch (UnknownHostException ex) {
            throw AiException.unavailable("AI provider host could not be resolved");
        } catch (IOException ex) {
            recordAiFailure(permit, callStartNanos);
            log.warn("AI provider transport failure for {}", provider);
            throw AiException.unavailable("AI provider request failed");
        } finally {
            recordAiNeutral(permit, callStartNanos);
        }

        return parseCompletionResponse(provider, responseBytes);
    }

    private CloseableHttpClient httpClient(AiProviderType provider, boolean personal) {
        if (provider == AiProviderType.VLLM_SELF_HOST) {
            return personal ? personalSelfHostedClient : workspaceSelfHostedClient;
        }
        return personal ? personalPublicClient : publicClient;
    }

    private void recordAiSuccess(IntegrationCircuitBreaker.AcquireResult permit, long startNanos) {
        if (circuitBreaker != null && permit != null) {
            circuitBreaker.recordSuccess(permit, System.nanoTime() - startNanos);
        }
    }

    private void recordAiFailure(IntegrationCircuitBreaker.AcquireResult permit, long startNanos) {
        if (circuitBreaker != null && permit != null) {
            circuitBreaker.recordFailure(permit, System.nanoTime() - startNanos);
        }
    }

    private void recordAiNeutral(IntegrationCircuitBreaker.AcquireResult permit, long startNanos) {
        if (circuitBreaker != null && permit != null) {
            circuitBreaker.recordNeutral(permit, System.nanoTime() - startNanos);
        }
    }

    HttpPost buildRequest(URI base, CompletionRequest request) {
        if (request.model() == null || request.model().isBlank()) {
            throw AiException.invalidInput("AI model must not be blank");
        }
        if (request.messages() == null || request.messages().isEmpty()
                || request.messages().stream().anyMatch(m -> m == null || m.role() == null || m.content() == null)) {
            throw AiException.invalidInput("AI prompt messages must contain a role and content");
        }
        HttpPost post = new HttpPost(buildEndpoint(base, request));
        post.setHeader("Accept", "application/json");
        String key = request.apiKey() == null ? "" : request.apiKey().strip();
        if (key.chars().anyMatch(ch -> ch < 33 || ch > 126)) {
            throw AiException.invalidInput("AI provider credential contains unsupported characters");
        }
        if (request.provider() == AiProviderType.CLAUDE) {
            post.setHeader("anthropic-version", "2023-06-01");
        }
        if (!key.isEmpty()) {
            switch (request.provider()) {
                case GEMINI -> post.setHeader("x-goog-api-key", key);
                case CLAUDE -> post.setHeader("x-api-key", key);
                default -> {
                    post.setHeader("Authorization", "Bearer " + key);
                    if (isOllamaChatEndpoint(base, request.provider())) {
                        post.setHeader("x-api-key", key);
                    }
                }
            }
        }
        try {
            post.setEntity(new StringEntity(objectMapper.writeValueAsString(requestBody(base, request)),
                    ContentType.APPLICATION_JSON));
        } catch (JsonProcessingException ex) {
            throw AiException.unavailable("Failed to serialize AI request payload");
        }
        return post;
    }

    private static URI buildEndpoint(URI base, CompletionRequest request) {
        if (isOllamaChatEndpoint(base, request.provider())) {
            return base;
        }
        String path = base.getRawPath();
        String suffix = switch (request.provider()) {
            case CODEX -> "/responses";
            case CLAUDE -> "/messages";
            case GEMINI -> "/models/" + geminiModelId(request.model()) + ":generateContent";
            case CUSTOM -> path.endsWith("/chat/completions") ? ""
                    : path.isEmpty() ? "/v1/chat/completions" : "/chat/completions";
            case DEEPSEEK, OPENAI, VLLM_SELF_HOST -> path.endsWith("/v1") ? "/chat/completions" : "/v1/chat/completions";
        };
        return URI.create(base + suffix);
    }

    private static boolean isOllamaChatEndpoint(URI base, AiProviderType provider) {
        if (provider != AiProviderType.VLLM_SELF_HOST && provider != AiProviderType.CUSTOM) {
            return false;
        }
        String path = base.getRawPath();
        return path != null && path.endsWith("/api/chat");
    }

    private static String geminiModelId(String model) {
        String id = model.startsWith("models/") ? model.substring("models/".length()) : model;
        if (!id.matches("[a-zA-Z0-9][a-zA-Z0-9._-]*")) {
            throw AiException.invalidInput("Gemini model must be a valid model ID");
        }
        return id;
    }

    private static Map<String, Object> requestBody(URI base, CompletionRequest request) {
        Map<String, Object> body = new LinkedHashMap<>();
        double temperature = request.temperature() != null ? request.temperature() : 0.2d;
        if (request.provider() != AiProviderType.GEMINI) {
            body.put("model", request.model());
        }
        switch (request.provider()) {
            case CODEX -> {
                body.put("input", chatMessages(conversationMessages(request)));
                body.put("instructions", jsonInstructions(request));
                body.put("store", false);
                body.put("text", Map.of("format", Map.of("type", "json_object")));
            }
            case GEMINI -> {
                body.put("systemInstruction", Map.of("parts", List.of(Map.of("text", jsonInstructions(request)))));
                body.put("contents", conversationMessages(request).stream()
                        .map(m -> Map.of("role", "assistant".equals(m.role()) ? "model" : m.role(),
                                "parts", List.of(Map.of("text", m.content()))))
                        .toList());
                body.put("generationConfig", Map.of("responseMimeType", "application/json", "temperature", temperature));
            }
            case CLAUDE -> {
                body.put("messages", chatMessages(conversationMessages(request)));
                body.put("system", jsonInstructions(request));
                body.put("max_tokens", CLAUDE_MAX_OUTPUT_TOKENS);
            }
            case DEEPSEEK, OPENAI, VLLM_SELF_HOST, CUSTOM -> {
                body.put("messages", chatMessages(request.messages()));
                if (isOllamaChatEndpoint(base, request.provider())) {
                    body.put("stream", false);
                    body.put("think", false);
                    body.put("format", "json");
                    body.put("options", Map.of("temperature", temperature));
                } else {
                    body.put("response_format", Map.of("type", "json_object"));
                    if (request.provider() == AiProviderType.DEEPSEEK
                            || ("api.deepseek.com".equalsIgnoreCase(base.getHost()) && "deepseek-flash".equals(request.model()))) {
                        body.put("thinking", Map.of("type", "disabled"));
                    }
                    body.put("temperature", temperature);
                }
            }
        }
        return body;
    }

    private static List<Map<String, String>> chatMessages(List<ChatPromptMessage> messages) {
        return messages.stream().map(m -> Map.of("role", m.role(), "content", m.content())).toList();
    }

    private static List<ChatPromptMessage> conversationMessages(CompletionRequest request) {
        return request.messages().stream().filter(m -> !isInstruction(m)).toList();
    }

    private static String jsonInstructions(CompletionRequest request) {
        return request.messages().stream()
                .filter(OpenAiCompatibleClient::isInstruction)
                .map(ChatPromptMessage::content)
                .collect(Collectors.joining("\n\n", "", "\n\n" + JSON_INSTRUCTION)).strip();
    }

    private static boolean isInstruction(ChatPromptMessage message) {
        return "system".equals(message.role()) || "developer".equals(message.role());
    }

    private byte[] readResponseEntity(HttpEntity entity) throws IOException {
        int maxBytes = Math.max(1024, aiProperties.getMaxResponseBytes());
        if (entity == null) {
            return new byte[0];
        }
        if (entity.getContentLength() > maxBytes) {
            throw AiException.unavailable("AI provider response exceeded max allowed bytes");
        }
        return readBounded(entity.getContent(), maxBytes);
    }

    private static byte[] readBounded(InputStream stream, int maxBytes) throws IOException {
        if (stream == null) {
            return new byte[0];
        }
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(Math.min(maxBytes, 8192));
        byte[] chunk = new byte[4096];
        int total = 0;
        int read;
        while ((read = stream.read(chunk)) != -1) {
            if (read > maxBytes - total) {
                throw AiException.unavailable("AI provider response exceeded max allowed bytes");
            }
            total += read;
            buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }

    CompletionResult parseCompletionResponse(AiProviderType provider, byte[] rawBytes) {
        if (rawBytes.length == 0) {
            throw AiException.unavailable("AI provider returned empty response body");
        }
        JsonNode root;
        try {
            root = objectMapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(rawBytes);
        } catch (IOException ex) {
            throw AiException.unavailable("AI provider returned malformed JSON response");
        }

        ProviderResponse response = providerResponse(provider, root);
        if (response.text().isBlank()) {
            throw AiException.unavailable("AI provider response missing message content");
        }

        String rawContent = stripMarkdownFences(response.text().strip());
        Map<String, Object> outputJson;
        try {
            outputJson = objectMapper.readerFor(MAP_TYPE).with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readValue(rawContent);
        } catch (JsonProcessingException ex) {
            throw AiException.unavailable("AI provider message content is not a valid JSON object");
        }
        if (outputJson == null || outputJson.isEmpty()) {
            throw AiException.unavailable("AI provider message JSON object is empty");
        }

        return new CompletionResult(outputJson, response.tokensIn(), response.tokensOut(), rawContent);
    }

    private static ProviderResponse providerResponse(AiProviderType provider, JsonNode root) {
        if (root == null || !root.isObject()) {
            throw AiException.unavailable("AI provider returned a malformed response");
        }
        JsonNode usage = root.path("usage");
        return switch (provider) {
            case CODEX -> new ProviderResponse(responsesText(root),
                    parseNonNegativeInt(usage.path("input_tokens")), parseNonNegativeInt(usage.path("output_tokens")));
            case GEMINI -> {
                JsonNode metadata = root.path("usageMetadata");
                JsonNode parts = root.path("candidates").path(0).path("content").path("parts");
                yield new ProviderResponse(textParts(parts, null),
                        tokenCount(metadata, "promptTokenCount", "toolUsePromptTokenCount"),
                        tokenCount(metadata, "candidatesTokenCount", "thoughtsTokenCount"));
            }
            case CLAUDE -> new ProviderResponse(textParts(root.path("content"), "text"),
                    tokenCount(usage, "input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"),
                    parseNonNegativeInt(usage.path("output_tokens")));
            case DEEPSEEK, OPENAI, VLLM_SELF_HOST, CUSTOM -> {
                JsonNode choices = root.path("choices");
                if (choices.isArray() && !choices.isEmpty()) {
                    JsonNode message = choices.path(0).path("message");
                    yield new ProviderResponse(message.path("content").asText(""),
                            parseNonNegativeInt(usage.path("prompt_tokens")), parseNonNegativeInt(usage.path("completion_tokens")));
                }
                JsonNode ollamaMessage = root.path("message");
                if ((provider == AiProviderType.VLLM_SELF_HOST || provider == AiProviderType.CUSTOM)
                        && ollamaMessage.isObject()) {
                    yield new ProviderResponse(ollamaMessage.path("content").asText(""),
                            parseNonNegativeInt(root.path("prompt_eval_count")),
                            parseNonNegativeInt(root.path("eval_count")));
                }
                yield new ProviderResponse("",
                        parseNonNegativeInt(usage.path("prompt_tokens")), parseNonNegativeInt(usage.path("completion_tokens")));
            }
        };
    }

    private static String responsesText(JsonNode root) {
        if (root.hasNonNull("status") && !"completed".equals(root.path("status").asText())) {
            throw AiException.unavailable("AI provider response did not complete");
        }
        StringBuilder text = new StringBuilder();
        for (JsonNode item : root.path("output")) {
            if ("message".equals(item.path("type").asText())) {
                text.append(textParts(item.path("content"), "output_text"));
            }
        }
        return text.toString();
    }

    private static String textParts(JsonNode parts, String type) {
        StringBuilder text = new StringBuilder();
        for (JsonNode part : parts) {
            JsonNode value = part.path("text");
            if (value.isTextual() && !part.path("thought").asBoolean(false)
                    && (type == null || type.equals(part.path("type").asText()))) {
                text.append(value.textValue());
            }
        }
        return text.toString();
    }

    private record ProviderResponse(String text, Integer tokensIn, Integer tokensOut) {
    }

    private static String stripMarkdownFences(String content) {
        if (!content.startsWith("```")) {
            return content;
        }
        int firstNewline = content.indexOf('\n');
        int lastFence = content.lastIndexOf("```");
        if (firstNewline > 0 && lastFence > firstNewline && lastFence == content.length() - 3) {
            return content.substring(firstNewline + 1, lastFence).trim();
        }
        return content;
    }

    private static Integer parseNonNegativeInt(JsonNode node) {
        if (!node.isIntegralNumber() || !node.canConvertToInt()) {
            return null;
        }
        int value = node.intValue();
        return value >= 0 ? value : null;
    }

    private static Integer tokenCount(JsonNode usage, String primaryField, String... additionalFields) {
        Integer primary = parseNonNegativeInt(usage.path(primaryField));
        if (primary == null) {
            return null;
        }
        long total = primary;
        for (String field : additionalFields) {
            Integer count = parseNonNegativeInt(usage.path(field));
            if (count != null) {
                total += count;
            }
        }
        return total <= Integer.MAX_VALUE ? (int) total : null;
    }

    private record ValidatingDnsResolver(AiProviderType provider, boolean allowLoopback, boolean personal)
            implements DnsResolver {
        @Override
        public InetAddress[] resolve(String host) throws UnknownHostException {
            InetAddress[] addresses = InetAddress.getAllByName(host);
            boolean loopbackHostname = OutboundIpPolicy.isLoopbackHostname(OutboundIpPolicy.normalizeHost(host));
            for (InetAddress address : addresses) {
                if (loopbackHostname && !address.isLoopbackAddress()) {
                    throw new ForbiddenAddressException();
                }
                try {
                    AiEndpointValidator.validateAddress(address, provider, allowLoopback, personal);
                } catch (AiException ex) {
                    throw new ForbiddenAddressException();
                }
            }
            return addresses;
        }

        @Override
        public String resolveCanonicalHostname(String host) {
            return host;
        }
    }

    private static final class ForbiddenAddressException extends UnknownHostException {
    }

    public record ChatPromptMessage(String role, String content) {
    }

    public record CompletionRequest(
            AiProviderType provider,
            String baseUrl,
            String model,
            String apiKey,
            List<ChatPromptMessage> messages,
            Double temperature
    ) {
        @Override
        public String toString() {
            return "CompletionRequest[provider=" + provider
                    + ", apiKeyConfigured=" + (apiKey != null && !apiKey.isBlank())
                    + ", messageCount=" + (messages != null ? messages.size() : 0) + "]";
        }
    }

    public record CompletionResult(
            Map<String, Object> outputJson,
            Integer tokensIn,
            Integer tokensOut,
            String rawContent
    ) {
    }
}
