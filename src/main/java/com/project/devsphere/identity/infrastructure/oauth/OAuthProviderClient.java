package com.project.devsphere.identity.infrastructure.oauth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.identity.application.OAuthException;
import com.project.devsphere.sharedkernel.security.OutboundIpPolicy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.StringJoiner;

/**
 * SSRF-hardened JDK {@link HttpClient} for Google and GitHub OAuth2 PKCE token exchanges and userinfo calls.
 */
@Component
public class OAuthProviderClient {

    private static final Logger log = LoggerFactory.getLogger(OAuthProviderClient.class);
    private static final int MAX_RESPONSE_BYTES = 1_048_576; // 1 MB
    private static final String USER_AGENT = "DevSphere-OAuth-Client";

    private final OAuthProperties properties;
    private final ObjectMapper objectMapper;
    private final Environment environment;
    private final HttpClient httpClient;

    public record GoogleUserInfo(
            String sub,
            String email,
            boolean emailVerified,
            String name,
            String picture) {
    }

    public record GitHubUserInfo(
            String id,
            String login) {
    }

    @FunctionalInterface
    interface DnsResolver {
        InetAddress[] resolveAll(String host) throws UnknownHostException;
    }

    @Autowired
    public OAuthProviderClient(
            OAuthProperties properties,
            @Autowired(required = false) ObjectMapper objectMapper,
            @Autowired(required = false) Environment environment) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper().findAndRegisterModules();
        this.environment = environment;
        long connectMs = Math.max(500L, properties.getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectMs))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    public HttpClient.Redirect redirectPolicy() {
        return httpClient.followRedirects();
    }

    public boolean isEffectiveAllowLoopback() {
        return properties.isAllowLoopback() && !isProdProfile(environment);
    }

    static boolean isProdProfile(Environment environment) {
        return environment != null && environment.acceptsProfiles(Profiles.of("prod"));
    }

    public URI validateEndpointUri(String rawUrl, String endpointName) {
        return validateEndpointUri(rawUrl, endpointName, isEffectiveAllowLoopback(), InetAddress::getAllByName);
    }

    static URI validateEndpointUri(String rawUrl, String endpointName, boolean allowLoopback) {
        return validateEndpointUri(rawUrl, endpointName, allowLoopback, InetAddress::getAllByName);
    }

    static URI validateEndpointUri(String rawUrl, String endpointName, boolean allowLoopback, DnsResolver dnsResolver) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw OAuthException.notConfigured("OAuth " + endpointName + " URL is not configured");
        }

        URI uri;
        try {
            uri = new URI(rawUrl.strip());
        } catch (URISyntaxException ex) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL is invalid");
        }

        if (uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL must not contain userinfo, query, or fragment");
        }

        int port = uri.getPort();
        if (port != -1 && (port <= 0 || port > 65535)) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL port is out of range");
        }

        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL must include a valid host");
        }

        String normalized = OutboundIpPolicy.normalizeHost(host);
        if (normalized.isEmpty() || normalized.contains("%") || OutboundIpPolicy.hasWhitespaceOrControl(normalized)) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL contains an invalid host");
        }

        if (OutboundIpPolicy.BLOCKED_METADATA_HOSTS.contains(normalized)) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL targets a forbidden metadata host");
        }

        boolean isIpv4Literal = OutboundIpPolicy.IPV4_LITERAL.matcher(normalized).matches();
        boolean isIpv6Literal = OutboundIpPolicy.isIpv6Literal(normalized);
        if (!isIpv4Literal && !isIpv6Literal && OutboundIpPolicy.NON_CANONICAL_NUMERIC_HOST.matcher(normalized).matches()) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL uses a non-canonical numeric host");
        }
        if (isIpv4Literal && OutboundIpPolicy.hasLeadingZeroOctet(normalized)) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL IPv4 octets must not contain leading zeros");
        }

        boolean loopbackHost = OutboundIpPolicy.isLoopbackHostname(normalized);
        if (isIpv4Literal || isIpv6Literal) {
            InetAddress address;
            try {
                address = InetAddress.getByName(normalized);
            } catch (UnknownHostException ex) {
                throw OAuthException.providerError("OAuth " + endpointName + " URL contains an invalid IP address");
            }
            boolean ipv4MappedInput = OutboundIpPolicy.isIpv4MappedInput(normalized, address);
            validateAddress(address, endpointName, allowLoopback, ipv4MappedInput);
            loopbackHost = address.isLoopbackAddress() && !ipv4MappedInput;
        } else {
            if (loopbackHost && !allowLoopback) {
                throw OAuthException.providerError("OAuth " + endpointName + " loopback host is not permitted");
            }
            try {
                InetAddress[] resolvedAddresses = dnsResolver.resolveAll(normalized);
                if (resolvedAddresses != null) {
                    for (InetAddress resolved : resolvedAddresses) {
                        validateAddress(resolved, endpointName, allowLoopback, false);
                    }
                }
            } catch (UnknownHostException ignored) {
                // Defer unreachable DNS errors to actual HTTP transport failure.
            }
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if ("https".equals(scheme)) {
            return uri;
        }
        if ("http".equals(scheme) && allowLoopback && loopbackHost) {
            return uri;
        }
        throw OAuthException.providerError("OAuth " + endpointName + " URL must use https");
    }

    public String exchangeGoogleCode(String code, String codeVerifier) {
        OAuthProperties.Google google = properties.getGoogle();
        if (!google.isConfigured()) {
            throw OAuthException.notConfigured("Google OAuth is not configured.");
        }
        URI tokenUri = validateEndpointUri(google.getTokenUrl(), "Google tokenUrl");

        Map<String, String> form = new LinkedHashMap<>();
        form.put("grant_type", "authorization_code");
        form.put("code", code);
        form.put("redirect_uri", google.getRedirectUri());
        form.put("client_id", google.getClientId());
        form.put("client_secret", google.getClientSecret());
        form.put("code_verifier", codeVerifier);

        JsonNode tokenJson = postFormJson(tokenUri, form, "Google token exchange");
        String accessToken = textField(tokenJson, "access_token");
        if (accessToken == null || accessToken.isBlank()) {
            throw OAuthException.providerError("Google token response did not include an access token.");
        }
        return accessToken;
    }

    public GoogleUserInfo fetchGoogleUserInfo(String accessToken) {
        OAuthProperties.Google google = properties.getGoogle();
        if (!google.isConfigured()) {
            throw OAuthException.notConfigured("Google OAuth is not configured.");
        }
        URI userinfoUri = validateEndpointUri(google.getUserinfoUrl(), "Google userinfoUrl");

        JsonNode json = getJson(userinfoUri, accessToken, "application/json", null, "Google userinfo");
        String sub = textField(json, "sub");
        String email = textField(json, "email");
        if (sub == null || sub.isBlank() || email == null || email.isBlank()) {
            throw OAuthException.providerError("Google userinfo response is missing required identity fields.");
        }
        boolean emailVerified = booleanField(json, "email_verified");
        String name = textField(json, "name");
        String picture = textField(json, "picture");
        return new GoogleUserInfo(sub.strip(), email.strip(), emailVerified, name, picture);
    }

    public String exchangeGitHubCode(String code, String codeVerifier) {
        OAuthProperties.GitHub github = properties.getGithub();
        if (!github.isConfigured()) {
            throw OAuthException.notConfigured("GitHub OAuth is not configured.");
        }
        URI tokenUri = validateEndpointUri(github.getTokenUrl(), "GitHub tokenUrl");

        Map<String, String> form = new LinkedHashMap<>();
        form.put("client_id", github.getClientId());
        form.put("client_secret", github.getClientSecret());
        form.put("code", code);
        form.put("redirect_uri", github.getRedirectUri());
        form.put("code_verifier", codeVerifier);

        JsonNode tokenJson = postFormJson(tokenUri, form, "GitHub token exchange");
        String error = textField(tokenJson, "error");
        if (error != null && !error.isBlank()) {
            throw OAuthException.providerError("GitHub token exchange rejected by provider.");
        }
        String accessToken = textField(tokenJson, "access_token");
        if (accessToken == null || accessToken.isBlank()) {
            throw OAuthException.providerError("GitHub token response did not include an access token.");
        }
        return accessToken;
    }

    public GitHubUserInfo fetchGitHubUserInfo(String accessToken) {
        OAuthProperties.GitHub github = properties.getGithub();
        if (!github.isConfigured()) {
            throw OAuthException.notConfigured("GitHub OAuth is not configured.");
        }
        URI userUri = validateEndpointUri(github.getUserUrl(), "GitHub userUrl");

        JsonNode json = getJson(userUri, accessToken, "application/vnd.github+json", "2022-11-28", "GitHub userinfo");
        JsonNode idNode = json.get("id");
        String id = idNode == null || idNode.isNull() ? null : idNode.asText();
        String login = textField(json, "login");
        if (id == null || id.isBlank() || login == null || login.isBlank()) {
            throw OAuthException.providerError("GitHub user response is missing required identity fields.");
        }
        return new GitHubUserInfo(id.strip(), login.strip());
    }

    private JsonNode postFormJson(URI uri, Map<String, String> formParams, String operation) {
        String encodedBody = encodeForm(formParams);
        long requestMs = Math.max(1000L, properties.getRequestTimeoutMs());
        HttpRequest request = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofMillis(requestMs))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .header("Accept", "application/json")
                .header("User-Agent", USER_AGENT)
                .POST(HttpRequest.BodyPublishers.ofString(encodedBody, StandardCharsets.UTF_8))
                .build();

        return executeAndParseJson(request, operation);
    }

    private JsonNode getJson(URI uri, String bearerToken, String accept, String githubApiVersion, String operation) {
        long requestMs = Math.max(1000L, properties.getRequestTimeoutMs());
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofMillis(requestMs))
                .header("Authorization", "Bearer " + bearerToken)
                .header("Accept", accept)
                .header("User-Agent", USER_AGENT)
                .GET();
        if (githubApiVersion != null) {
            builder.header("X-GitHub-Api-Version", githubApiVersion);
        }
        return executeAndParseJson(builder.build(), operation);
    }

    private JsonNode executeAndParseJson(HttpRequest request, String operation) {
        HttpResponse<InputStream> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw OAuthException.providerError(operation + " interrupted.", ex);
        } catch (IOException ex) {
            log.warn("{} failed due to transport error: {}", operation, ex.getClass().getSimpleName());
            throw OAuthException.providerError(operation + " failed due to provider transport error.", ex);
        }

        int status = response.statusCode();
        String body = readBoundedBody(response, operation);
        if (status < 200 || status >= 300) {
            log.warn("{} failed with HTTP status {}", operation, status);
            throw OAuthException.providerError(operation + " failed with HTTP " + status + ".");
        }

        try {
            return objectMapper.readTree(body);
        } catch (Exception ex) {
            throw OAuthException.providerError(operation + " returned invalid JSON.", ex);
        }
    }

    private static String readBoundedBody(HttpResponse<InputStream> response, String operation) {
        try (InputStream in = response.body()) {
            if (in == null) {
                return "";
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > MAX_RESPONSE_BYTES) {
                    throw OAuthException.providerError(operation + " response exceeded maximum allowed size.");
                }
                out.write(buffer, 0, read);
            }
            return out.toString(StandardCharsets.UTF_8);
        } catch (IOException ex) {
            throw OAuthException.providerError("Failed to read " + operation + " response.", ex);
        }
    }

    private static String encodeForm(Map<String, String> params) {
        StringJoiner joiner = new StringJoiner("&");
        for (Map.Entry<String, String> entry : params.entrySet()) {
            String key = URLEncoder.encode(entry.getKey(), StandardCharsets.UTF_8);
            String val = URLEncoder.encode(entry.getValue() == null ? "" : entry.getValue(), StandardCharsets.UTF_8);
            joiner.add(key + "=" + val);
        }
        return joiner.toString();
    }

    private static void validateAddress(
            InetAddress address,
            String endpointName,
            boolean allowLoopback,
            boolean ipv4MappedInputLiteral) {
        String violation = OutboundIpPolicy.checkAddressViolation(address, ipv4MappedInputLiteral, allowLoopback, false);
        if (violation != null) {
            throw OAuthException.providerError("OAuth " + endpointName + " URL " + violation);
        }
    }

    private static String textField(JsonNode node, String field) {
        if (node == null || !node.has(field) || node.get(field).isNull()) {
            return null;
        }
        return node.get(field).asText();
    }

    private static boolean booleanField(JsonNode node, String field) {
        if (node == null || !node.has(field) || node.get(field).isNull()) {
            return false;
        }
        JsonNode val = node.get(field);
        if (val.isBoolean()) {
            return val.asBoolean();
        }
        return "true".equalsIgnoreCase(val.asText());
    }
}
