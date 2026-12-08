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
 *   <li>{@code OPENAI} requires {@code https} and rejects loopback, localhost, and private literals.</li>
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

    public static URI validate(String rawBaseUrl, AiProviderType provider, boolean allowLoopbackSelfHost) {
        if (provider == null) {
            throw AiException.invalidInput("AI provider must not be null");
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
        if (loopbackHost && (provider == AiProviderType.OPENAI || !allowLoopbackSelfHost)) {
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
            validateAddress(address, provider, allowLoopbackSelfHost, ipv4MappedInput);
            if (address.isLoopbackAddress() && !ipv4MappedInput) {
                loopbackHost = true;
            }
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (provider == AiProviderType.OPENAI) {
            if (!"https".equals(scheme)) {
                throw AiException.invalidInput("OPENAI endpoint must use https");
            }
        } else {
            boolean allowedLoopbackHttp = allowLoopbackSelfHost && loopbackHost && "http".equals(scheme);
            if (!"https".equals(scheme) && !allowedLoopbackHttp) {
                throw AiException.invalidInput("VLLM_SELF_HOST endpoint must use https");
            }
        }

        return stripTrailingSlash(uri);
    }

    /**
     * Validates a parsed or DNS-resolved {@link InetAddress} against SSRF restrictions.
     */
    public static void validateAddress(InetAddress address, AiProviderType provider, boolean allowLoopbackSelfHost) {
        validateAddress(address, provider, allowLoopbackSelfHost, false);
    }

    private static void validateAddress(
            InetAddress address,
            AiProviderType provider,
            boolean allowLoopbackSelfHost,
            boolean ipv4MappedInputLiteral) {
        boolean allowLoopback = provider != AiProviderType.OPENAI && allowLoopbackSelfHost;
        boolean allowPrivateRanges = provider != AiProviderType.OPENAI;
        String violation = OutboundIpPolicy.checkAddressViolation(
                address, ipv4MappedInputLiteral, allowLoopback, allowPrivateRanges);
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
        String trimmedPath = path;
        while (trimmedPath.endsWith("/")) {
            trimmedPath = trimmedPath.substring(0, trimmedPath.length() - 1);
        }
        try {
            return new URI(
                    uri.getScheme(),
                    uri.getRawUserInfo(),
                    uri.getHost(),
                    uri.getPort(),
                    trimmedPath.isEmpty() ? null : trimmedPath,
                    null,
                    null
            );
        } catch (URISyntaxException ex) {
            return uri;
        }
    }
}
