package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.AiProperties;
import com.project.devsphere.sharedkernel.security.OutboundIpPolicy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.Objects;

/**
 * SSRF guard for AI provider base URLs mirroring {@code AwsS3StorageProvider} validation rigor.
 *
 * <ul>
 *   <li>Rejects userinfo, query parameters, and fragments.</li>
 *   <li>Always rejects cloud metadata hosts/IPs, link-local, multicast, and unspecified addresses.</li>
 *   <li>Named cloud providers with an official base use that exact HTTPS endpoint.</li>
 *   <li>Cloud and custom endpoints reject loopback, localhost, and private addresses.</li>
 *   <li>{@code VLLM_SELF_HOST} allows {@code https} always and permits plain {@code http} / loopback
 *       only for loopback hosts when {@code devsphere.ai.allow-loopback-self-host=true} outside {@code prod}.</li>
 * </ul>
 */
@Component
public class AiEndpointValidator {

    private final boolean allowLoopbackSelfHost;

    public AiEndpointValidator(AiProperties aiProperties) {
        this(aiProperties, null);
    }

    @Autowired
    public AiEndpointValidator(AiProperties aiProperties, Environment environment) {
        this(Objects.requireNonNull(aiProperties, "aiProperties must not be null").isAllowLoopbackSelfHost()
                && !isProdProfile(environment));
    }

    public AiEndpointValidator(boolean allowLoopbackSelfHost) {
        this.allowLoopbackSelfHost = allowLoopbackSelfHost;
    }

    public boolean isLoopbackSelfHostAllowed() {
        return allowLoopbackSelfHost;
    }

    public URI validate(String rawBaseUrl, AiProviderType provider) {
        return validate(rawBaseUrl, provider, allowLoopbackSelfHost);
    }

    public URI validatePersonal(String rawBaseUrl, AiProviderType provider) {
        return validate(rawBaseUrl, provider, allowLoopbackSelfHost, true);
    }

    public static URI validate(String rawBaseUrl, AiProviderType provider, boolean allowLoopbackSelfHost) {
        return validate(rawBaseUrl, provider, allowLoopbackSelfHost, false);
    }

    private static URI validate(
            String rawBaseUrl, AiProviderType provider, boolean allowLoopbackSelfHost, boolean personal) {
        if (provider == null) {
            throw AiException.invalidInput("AI provider must not be null");
        }
        String officialBase = provider.officialBaseUrl();
        if ((rawBaseUrl == null || rawBaseUrl.isBlank()) && officialBase != null) {
            return URI.create(officialBase);
        }
        if (rawBaseUrl == null || rawBaseUrl.isBlank()) {
            throw AiException.invalidInput("baseUrl must not be blank");
        }

        String trimmed = rawBaseUrl.strip();
        URI uri;
        try {
            uri = new URI(trimmed);
        } catch (URISyntaxException ex) {
            throw AiException.invalidInput("baseUrl is not a valid URI");
        }

        if (uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw AiException.invalidInput("baseUrl must not contain userinfo, query, or fragment");
        }

        int port = uri.getPort();
        if (port != -1 && (port <= 0 || port > 65535)) {
            throw AiException.invalidInput("baseUrl port is out of range");
        }

        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw AiException.invalidInput("baseUrl must include a valid host");
        }

        URI base = stripTrailingSlash(uri);
        if (officialBase != null) {
            URI official = URI.create(officialBase);
            if (!official.equals(base)) {
                throw AiException.invalidInput(provider + " endpoint must use " + officialBase);
            }
            return official;
        }

        String normalized = OutboundIpPolicy.normalizeHost(host);
        if (normalized.isEmpty() || normalized.contains("%") || OutboundIpPolicy.hasWhitespaceOrControl(normalized)) {
            throw AiException.invalidInput("baseUrl contains an invalid host");
        }

        if (OutboundIpPolicy.BLOCKED_METADATA_HOSTS.contains(normalized)) {
            throw AiException.invalidInput("baseUrl targets a forbidden metadata host");
        }

        boolean isIpv4Literal = OutboundIpPolicy.IPV4_LITERAL.matcher(normalized).matches();
        boolean isIpv6Literal = OutboundIpPolicy.isIpv6Literal(normalized);
        if (!isIpv4Literal && !isIpv6Literal && OutboundIpPolicy.NON_CANONICAL_NUMERIC_HOST.matcher(normalized).matches()) {
            throw AiException.invalidInput("baseUrl uses a non-canonical numeric host");
        }

        if (isIpv4Literal && OutboundIpPolicy.hasLeadingZeroOctet(normalized)) {
            throw AiException.invalidInput("baseUrl IPv4 octets must not contain leading zeros");
        }

        boolean loopbackHost = OutboundIpPolicy.isLoopbackHostname(normalized);
        boolean allowLoopback = provider == AiProviderType.VLLM_SELF_HOST && allowLoopbackSelfHost;
        if (loopbackHost && !allowLoopback) {
            throw AiException.invalidInput("baseUrl loopback host is not permitted for " + provider);
        }

        if (isIpv4Literal || isIpv6Literal) {
            InetAddress address;
            try {
                address = InetAddress.getByName(normalized);
            } catch (UnknownHostException ex) {
                throw AiException.invalidInput("baseUrl contains an invalid IP address");
            }
            boolean ipv4MappedInput = OutboundIpPolicy.isIpv4MappedInput(normalized, address);
            validateAddress(address, provider, allowLoopbackSelfHost, personal, ipv4MappedInput);
            if (address.isLoopbackAddress() && !ipv4MappedInput) {
                loopbackHost = true;
            }
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean allowedLoopbackHttp = allowLoopback && loopbackHost && "http".equals(scheme);
        if (!"https".equals(scheme) && !allowedLoopbackHttp) {
            throw AiException.invalidInput(provider + " endpoint must use https");
        }

        return base;
    }

    /**
     * Validates a parsed or DNS-resolved {@link InetAddress} against SSRF restrictions.
     */
    public static void validateAddress(InetAddress address, AiProviderType provider, boolean allowLoopbackSelfHost) {
        validateAddress(address, provider, allowLoopbackSelfHost, false, false);
    }

    public static void validateAddress(
            InetAddress address, AiProviderType provider, boolean allowLoopbackSelfHost, boolean personal) {
        validateAddress(address, provider, allowLoopbackSelfHost, personal, false);
    }

    private static void validateAddress(
            InetAddress address,
            AiProviderType provider,
            boolean allowLoopbackSelfHost,
            boolean personal,
            boolean ipv4MappedInputLiteral) {
        boolean selfHosted = provider == AiProviderType.VLLM_SELF_HOST;
        String violation = OutboundIpPolicy.checkAddressViolation(
                address, ipv4MappedInputLiteral, selfHosted && allowLoopbackSelfHost, selfHosted && !personal);
        if (violation != null) {
            throw AiException.invalidInput("baseUrl " + violation);
        }
    }

    public static boolean isIpLiteral(String host) {
        return OutboundIpPolicy.isIpLiteral(host);
    }

    static String normalizeHost(String host) {
        return OutboundIpPolicy.normalizeHost(host);
    }

    private static boolean isProdProfile(Environment environment) {
        return environment != null && environment.acceptsProfiles(Profiles.of("prod"));
    }

    private static URI stripTrailingSlash(URI uri) {
        String path = uri.getRawPath();
        if (path == null || path.isEmpty() || !path.endsWith("/")) {
            return uri;
        }
        String url = uri.toString();
        int end = url.length();
        while (end > 0 && url.charAt(end - 1) == '/') {
            end--;
        }
        return URI.create(url.substring(0, end));
    }
}
