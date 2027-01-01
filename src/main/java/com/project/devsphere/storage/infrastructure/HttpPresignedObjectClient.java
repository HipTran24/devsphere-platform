package com.project.devsphere.storage.infrastructure;

import com.project.devsphere.sharedkernel.security.OutboundIpPolicy;
import com.project.devsphere.storage.application.StorageException;
import com.project.devsphere.storage.application.StorageObjectClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Locale;
import java.util.Objects;

/**
 * {@link StorageObjectClient} backed by {@link java.net.http.HttpClient} with SSRF validation on
 * presigned URLs. Never logs or exposes raw presigned query signatures.
 */
@Component
public class HttpPresignedObjectClient implements StorageObjectClient {

    private static final long DEFAULT_TIMEOUT_MS = 10_000L;

    private final HttpClient httpClient;
    private final Duration requestTimeout;
    private final boolean allowInsecureEndpoint;

    public HttpPresignedObjectClient(S3StorageProperties properties) {
        this(properties, null, null);
    }

    @Autowired
    public HttpPresignedObjectClient(
            S3StorageProperties properties,
            @Autowired(required = false) Environment environment) {
        this(properties, null, environment);
    }

    HttpPresignedObjectClient(S3StorageProperties properties, HttpClient httpClient) {
        this(properties, httpClient, null);
    }

    HttpPresignedObjectClient(
            S3StorageProperties properties,
            HttpClient httpClient,
            Environment environment) {
        Objects.requireNonNull(properties, "properties must not be null");
        long timeoutMs = properties.getHttpTimeoutMs() > 0 ? properties.getHttpTimeoutMs() : DEFAULT_TIMEOUT_MS;
        this.requestTimeout = Duration.ofMillis(timeoutMs);
        this.allowInsecureEndpoint = properties.isAllowInsecureEndpoint() && !isProdProfile(environment);
        this.httpClient = httpClient != null
                ? httpClient
                : HttpClient.newBuilder()
                        .connectTimeout(this.requestTimeout)
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build();
    }

    public HttpClient.Redirect redirectPolicy() {
        return httpClient.followRedirects();
    }

    private static boolean isProdProfile(Environment environment) {
        return environment != null && environment.acceptsProfiles(Profiles.of("prod"));
    }

    @Override
    public boolean verifyObjectExists(String presignedUrl) {
        return requestWithoutBody(presignedUrl, "HEAD");
    }

    @Override
    public void deleteObject(String presignedUrl) {
        requestWithoutBody(presignedUrl, "DELETE");
    }

    private boolean requestWithoutBody(String presignedUrl, String method) {
        URI uri = validatePresignedUrl(presignedUrl, allowInsecureEndpoint);
        HttpRequest request = HttpRequest.newBuilder(uri)
                .method(method, HttpRequest.BodyPublishers.noBody())
                .timeout(requestTimeout)
                .build();
        try {
            HttpResponse<Void> response = httpClient.send(request, HttpResponse.BodyHandlers.discarding());
            int status = response.statusCode();
            if (status >= 200 && status < 300) {
                return true;
            }
            if (status == 404) {
                return false;
            }
            throw StorageException.storageUnavailable(
                    "Storage object verification failed for " + safeLocation(uri) + " with HTTP status " + status);
        } catch (StorageException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw StorageException.storageUnavailable(
                    "Storage object verification interrupted for " + safeLocation(uri));
        } catch (IOException ex) {
            throw StorageException.storageUnavailable(
                    "Storage object verification failed for " + safeLocation(uri) + ": " + ex.getClass().getSimpleName());
        }
    }

    @Override
    public byte[] readObject(String presignedUrl, int expectedSize) {
        URI uri = validatePresignedUrl(presignedUrl, allowInsecureEndpoint);
        HttpRequest request = HttpRequest.newBuilder(uri).timeout(requestTimeout).GET().build();
        try {
            HttpResponse<byte[]> response = httpClient.send(request, info ->
                    info.statusCode() == 200
                            ? HttpResponse.BodySubscribers.limiting(HttpResponse.BodySubscribers.ofByteArray(), expectedSize + 1L)
                            : HttpResponse.BodySubscribers.replacing(new byte[0]));
            if (response.statusCode() == 404) {
                throw StorageException.storageObjectMissing("Uploaded object not found");
            }
            if (response.statusCode() != 200) {
                throw StorageException.storageUnavailable("Could not read the uploaded object");
            }
            if (response.body().length != expectedSize) {
                throw StorageException.invalidFileSize("Uploaded size differs from the declared size");
            }
            return response.body();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw StorageException.storageUnavailable("Storage read interrupted");
        } catch (IOException ex) {
            throw StorageException.storageUnavailable("Storage read failed or exceeded the declared size");
        }
    }

    @Override
    public void uploadObject(String presignedPutUrl, byte[] content, String contentType) {
        URI uri = validatePresignedUrl(presignedPutUrl, allowInsecureEndpoint);
        if (content == null) {
            throw StorageException.validationFailed("Upload content must not be null");
        }
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .PUT(HttpRequest.BodyPublishers.ofByteArray(content))
                .timeout(requestTimeout);
        if (contentType != null && !contentType.isBlank()) {
            builder.header("Content-Type", StorageKeyValidator.requireValidContentType(contentType.strip()));
        }
        try {
            HttpResponse<Void> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.discarding());
            int status = response.statusCode();
            if (status < 200 || status >= 300) {
                throw StorageException.storageUnavailable(
                        "Storage object upload failed for " + safeLocation(uri) + " with HTTP status " + status);
            }
        } catch (StorageException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw StorageException.storageUnavailable(
                    "Storage object upload interrupted for " + safeLocation(uri));
        } catch (IOException ex) {
            throw StorageException.storageUnavailable(
                    "Storage object upload failed for " + safeLocation(uri) + ": " + ex.getClass().getSimpleName());
        }
    }

    /** Validates a presigned URL against SSRF targets while preserving signed query parameters. */
    public static URI validatePresignedUrl(String rawUrl, boolean allowInsecureEndpoint) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw StorageException.validationFailed("Presigned storage URL must not be blank");
        }
        URI uri;
        try {
            uri = new URI(rawUrl.strip());
        } catch (URISyntaxException ex) {
            throw StorageException.validationFailed("Presigned storage URL is not a valid URI");
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!"https".equals(scheme) && !(allowInsecureEndpoint && "http".equals(scheme))) {
            throw StorageException.validationFailed("Presigned storage URL must use https");
        }
        if (uri.getRawUserInfo() != null || uri.getRawFragment() != null) {
            throw StorageException.validationFailed("Presigned storage URL must not carry userinfo or fragment");
        }
        int port = uri.getPort();
        if (port != -1 && (port <= 0 || port > 65535)) {
            throw StorageException.validationFailed("Presigned storage URL port is out of range");
        }

        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw StorageException.validationFailed("Presigned storage URL must include a host");
        }

        String normalized = OutboundIpPolicy.normalizeHost(host);
        if (normalized.isEmpty() || normalized.contains("%") || OutboundIpPolicy.hasWhitespaceOrControl(normalized)) {
            throw StorageException.validationFailed("Presigned storage URL contains an invalid host");
        }
        if (OutboundIpPolicy.BLOCKED_METADATA_HOSTS.contains(normalized)) {
            throw StorageException.validationFailed("Presigned storage URL targets a forbidden metadata host");
        }
        if (OutboundIpPolicy.isLoopbackHostname(normalized) && !allowInsecureEndpoint) {
            throw StorageException.validationFailed("Presigned storage URL loopback host is not permitted");
        }

        boolean isIpv4Literal = OutboundIpPolicy.IPV4_LITERAL.matcher(normalized).matches();
        boolean isIpv6Literal = OutboundIpPolicy.isIpv6Literal(normalized);
        if (!isIpv4Literal && !isIpv6Literal && OutboundIpPolicy.NON_CANONICAL_NUMERIC_HOST.matcher(normalized).matches()) {
            throw StorageException.validationFailed("Presigned storage URL uses a non-canonical numeric host");
        }
        if (isIpv4Literal && OutboundIpPolicy.hasLeadingZeroOctet(normalized)) {
            throw StorageException.validationFailed("Presigned storage URL IPv4 octets must not contain leading zeros");
        }

        if (isIpv4Literal || isIpv6Literal) {
            try {
                InetAddress address = InetAddress.getByName(normalized);
                boolean ipv4MappedInput = OutboundIpPolicy.isIpv4MappedInput(normalized, address);
                validateAddress(address, allowInsecureEndpoint, ipv4MappedInput);
            } catch (UnknownHostException ex) {
                throw StorageException.validationFailed("Presigned storage URL contains an invalid IP address");
            }
        } else {
            try {
                for (InetAddress resolved : InetAddress.getAllByName(normalized)) {
                    validateAddress(resolved, allowInsecureEndpoint, false);
                }
            } catch (UnknownHostException ignored) {
                // Defer unreachable host errors to HTTP transport -> 503 STORAGE_UNAVAILABLE.
            }
        }
        return uri;
    }

    private static void validateAddress(
            InetAddress address,
            boolean allowInsecureEndpoint,
            boolean ipv4MappedInputLiteral) {
        String violation = OutboundIpPolicy.checkAddressViolation(
                address, ipv4MappedInputLiteral, allowInsecureEndpoint, allowInsecureEndpoint);
        if (violation != null) {
            throw StorageException.validationFailed("Presigned storage URL " + violation);
        }
    }

    /** Omits query string so signed URL credentials/signatures are never included in logs or errors. */
    private static String safeLocation(URI uri) {
        String portPart = uri.getPort() > 0 ? ":" + uri.getPort() : "";
        String path = uri.getRawPath() != null ? uri.getRawPath() : "";
        return uri.getScheme() + "://" + uri.getHost() + portPart + path;
    }
}
