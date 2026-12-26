package com.project.devsphere.gitintegration.infrastructure;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreaker;
import com.project.devsphere.sharedkernel.resilience.IntegrationCircuitBreakerRegistry;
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
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * SSRF-hardened GitHub REST API client authenticated with cached GitHub App installation tokens.
 *
 * <p>Enforces GitHub API headers, inspects rate-limit headers ({@code X-RateLimit-Remaining},
 * {@code X-RateLimit-Reset}, {@code Retry-After}), retries once on HTTP 401 after invalidating
 * the cached installation token, and translates rate-limit, 5xx, and transport failures into
 * non-fatal {@link GitHubApiUnavailableException}.
 */
@Component
public class GitHubRestClient {

    private static final Logger log = LoggerFactory.getLogger(GitHubRestClient.class);

    public static final String ACCEPT_HEADER = "application/vnd.github+json";
    public static final String API_VERSION = "2022-11-28";
    public static final String USER_AGENT = "DevSphere-GitHub-App";

    private static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MB
    private static final int MAX_SOURCE_ARCHIVE_BYTES = 16 * 1024 * 1024;
    private static final int MAX_DRAIN_BYTES = 64 * 1024; // 64 KB
    private static final Pattern SAFE_SEGMENT = Pattern.compile("^[A-Za-z0-9._-]+$");

    private final GitHubAppProperties properties;
    private final GitHubInstallationTokenService tokenService;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final Environment environment;
    private final HttpClient httpClient;
    private final IntegrationCircuitBreaker circuitBreaker;

    public GitHubRestClient(
            GitHubAppProperties properties,
            GitHubInstallationTokenService tokenService,
            ObjectMapper objectMapper,
            Environment environment) {
        this(properties, tokenService, objectMapper, Clock.systemUTC(), environment, null);
    }

    @Autowired
    public GitHubRestClient(
            GitHubAppProperties properties,
            GitHubInstallationTokenService tokenService,
            @Autowired(required = false) ObjectMapper objectMapper,
            @Autowired(required = false) Environment environment,
            @Autowired(required = false) IntegrationCircuitBreakerRegistry circuitBreakerRegistry) {
        this(properties, tokenService, objectMapper, Clock.systemUTC(), environment, circuitBreakerRegistry);
    }

    public GitHubRestClient(
            GitHubAppProperties properties,
            GitHubInstallationTokenService tokenService,
            ObjectMapper objectMapper) {
        this(properties, tokenService, objectMapper, Clock.systemUTC(), null, null);
    }

    public GitHubRestClient(
            GitHubAppProperties properties,
            GitHubInstallationTokenService tokenService,
            ObjectMapper objectMapper,
            Clock clock) {
        this(properties, tokenService, objectMapper, clock, null, null);
    }

    public GitHubRestClient(
            GitHubAppProperties properties,
            GitHubInstallationTokenService tokenService,
            ObjectMapper objectMapper,
            Clock clock,
            Environment environment) {
        this(properties, tokenService, objectMapper, clock, environment, null);
    }

    public GitHubRestClient(
            GitHubAppProperties properties,
            GitHubInstallationTokenService tokenService,
            ObjectMapper objectMapper,
            Clock clock,
            Environment environment,
            IntegrationCircuitBreakerRegistry circuitBreakerRegistry) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.tokenService = Objects.requireNonNull(tokenService, "tokenService must not be null");
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper().findAndRegisterModules();
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.environment = environment;
        this.circuitBreaker = circuitBreakerRegistry != null
                ? circuitBreakerRegistry.get(IntegrationCircuitBreakerRegistry.GITHUB)
                : null;
        long connectMs = Math.max(500L, properties.getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectMs))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    public HttpClient.Redirect redirectPolicy() {
        return httpClient.followRedirects();
    }

    static boolean isEffectiveAllowLoopbackApi(GitHubAppProperties properties, Environment environment) {
        return properties != null && properties.isAllowLoopbackApi() && !isProdProfile(environment);
    }

    static boolean isProdProfile(Environment environment) {
        return environment != null && environment.acceptsProfiles(Profiles.of("prod"));
    }

    /**
     * Fetches recent pull requests via {@code GET /repos/{owner}/{repo}/pulls?state=all&per_page=30}.
     */
    public List<Map<String, Object>> listPullRequests(long installationId, String owner, String repo) {
        return listPullRequests(installationId, owner, repo, false);
    }

    public List<Map<String, Object>> listPullRequests(long installationId, String owner, String repo, boolean allowPublicUnauthenticated) {
        String path = "/repos/" + encodeSegment(owner, "owner") + "/" + encodeSegment(repo, "repo")
                + "/pulls?state=all&per_page=30";
        return getJsonList(installationId, path, allowPublicUnauthenticated);
    }

    /**
     * Fetches recent commits via {@code GET /repos/{owner}/{repo}/commits?per_page=30}.
     */
    public List<Map<String, Object>> listCommits(long installationId, String owner, String repo) {
        return listCommits(installationId, owner, repo, false);
    }

    public List<Map<String, Object>> listCommits(long installationId, String owner, String repo, boolean allowPublicUnauthenticated) {
        String path = "/repos/" + encodeSegment(owner, "owner") + "/" + encodeSegment(repo, "repo")
                + "/commits?per_page=30";
        return getJsonList(installationId, path, allowPublicUnauthenticated);
    }

    /**
     * Verifies a public repository's numeric ID, full name, and public visibility when syncing without a GitHub App token.
     */
    public void verifyPublicRepository(long expectedRepositoryId, String owner, String repo) {
        String path = "/repos/" + encodeSegment(owner, "owner") + "/" + encodeSegment(repo, "repo");
        Map<String, Object> metadata = getJsonObject(0L, path, true);
        String expectedFullName = owner.trim() + "/" + repo.trim();
        boolean publicVisible = "public".equalsIgnoreCase(Objects.toString(metadata.get("visibility"), ""))
                || Boolean.FALSE.equals(metadata.get("private"));
        if (!(metadata.get("id") instanceof Number id)
                || id.longValue() != expectedRepositoryId
                || !expectedFullName.equalsIgnoreCase(Objects.toString(metadata.get("full_name"), ""))
                || !publicVisible) {
            throw new GitHubApiUnavailableException("Public GitHub repository verification failed for " + expectedFullName);
        }
    }

    /** Read the selected revision, never a moving branch or a URL from a webhook payload. */
    public List<?> reviewFiles(long installationId, long repositoryId, String fullName,
                               String baseSha, String headSha, boolean verifiedInstallation) {
        if (headSha == null || !headSha.matches("[a-f0-9]{40}")
                || (baseSha != null && !baseSha.matches("[a-f0-9]{40}"))) {
            throw new GitHubApiUnavailableException("Invalid review revision");
        }
        String[] names = fullName.split("/", -1);
        if (names.length != 2) throw new GitHubApiUnavailableException("Invalid repository name");
        String path = "/repos/" + encodeSegment(names[0], "owner") + "/" + encodeSegment(names[1], "repo");
        boolean allowPublicFallback = !properties.isEnabled() && !verifiedInstallation;
        // IDs and names entered by a PM can be mismatched or stale after a repository transfer.
        Map<String, Object> repo = getJsonObject(installationId, path, allowPublicFallback);
        if (!(repo.get("id") instanceof Number id) || id.longValue() != repositoryId
                || !fullName.equalsIgnoreCase(Objects.toString(repo.get("full_name"), ""))
                || (!verifiedInstallation && !"public".equals(repo.get("visibility")))) {
            return List.of();
        }
        String revision = baseSha == null ? "/commits/" + headSha : "/compare/" + baseSha + "..." + headSha;
        Map<String, Object> comparison = getJsonObject(installationId, path + revision + "?per_page=10", allowPublicFallback);
        if (baseSha == null && !headSha.equals(comparison.get("sha"))) return List.of();
        if (baseSha != null && (!(comparison.get("base_commit") instanceof Map<?, ?> base)
                || !baseSha.equals(base.get("sha")))) return List.of();
        return comparison.get("files") instanceof List<?> files ? files : List.of();
    }

    public record SourceRevision(String fullName, String branch, String sha) {}

    /** Recheck remote repository identity and access before using any cached source. */
    public SourceRevision sourceRevision(long installationId, long repositoryId, String fullName, boolean verifiedInstallation) {
        String path = sourceRepositoryPath(fullName);
        Map<String, Object> metadata = sourceObject(installationId, path, verifiedInstallation);
        if (!(metadata.get("id") instanceof Number id) || id.longValue() != repositoryId
                || !fullName.equalsIgnoreCase(Objects.toString(metadata.get("full_name"), ""))
                || (!verifiedInstallation && !"public".equals(metadata.get("visibility")))
                || !(metadata.get("default_branch") instanceof String branch)) {
            throw new GitHubApiUnavailableException("Repository source is unavailable.");
        }
        // The commits endpoint uses the default branch when sha is omitted.
        try {
            String body = sourceJson(installationId, path + "/commits?per_page=1", verifiedInstallation);
            List<Map<String, Object>> commits = objectMapper.readValue(body, new TypeReference<>() {});
            if (commits == null || commits.isEmpty() || !(commits.getFirst().get("sha") instanceof String sha)
                    || !sha.matches("[a-f0-9]{40}")) {
                throw new GitHubApiUnavailableException("No default branch revision is available.");
            }
            return new SourceRevision(fullName, branch, sha);
        } catch (IOException ex) {
            throw new GitHubApiUnavailableException("Cannot read the default branch revision.");
        }
    }

    /** Resolve names to immutable commits using the verified connection, never a caller-supplied URL. */
    public List<SourceRevision> sourceBranches(long installationId, SourceRevision current, boolean verified) {
        String path = sourceRepositoryPath(current.fullName()) + "/branches?per_page=100&page=";
        var heads = new java.util.LinkedHashMap<String, SourceRevision>();
        heads.put(current.branch(), current);
        for (int page = 1; page <= 100; page++) {
            List<Map<String, Object>> rows;
            try {
                rows = objectMapper.readValue(sourceJson(installationId, path + page, verified), new TypeReference<>() {});
            } catch (IOException ex) {
                throw new GitHubApiUnavailableException("Cannot read repository branches.");
            }
            if (rows == null) throw new GitHubApiUnavailableException("No branch data.");
            for (var row : rows) {
                if (row == null || !(row.get("name") instanceof String name) || name.isBlank() || name.length() > 500
                        || name.codePoints().anyMatch(Character::isISOControl)
                        || !(row.get("commit") instanceof Map<?, ?> commit)
                        || !(commit.get("sha") instanceof String sha) || !sha.matches("[0-9a-f]{40}")) {
                    throw new GitHubApiUnavailableException("Invalid repository branch.");
                }
                heads.put(name, new SourceRevision(current.fullName(), name, sha));
            }
            if (rows.size() < 100) return List.copyOf(heads.values());
        }
        throw new GitHubApiUnavailableException("Too many branches to enumerate safely.");
    }

    public byte[] sourceArchive(long installationId, SourceRevision revision, boolean verifiedInstallation) {
        if (!revision.sha().matches("[a-f0-9]{40}")) {
            throw new GitHubApiUnavailableException("Invalid source revision.");
        }
        String path = sourceRepositoryPath(revision.fullName());
        URI archiveUri = URI.create(sourceApi().toString() + path + "/zipball/" + revision.sha());
        String token = verifiedInstallation ? tokenService.getInstallationToken(installationId) : null;
        HttpResponse<InputStream> redirect = sendGet(archiveUri, token);
        if (verifiedInstallation && redirect.statusCode() == 401) {
            drainQuietly(redirect);
            tokenService.invalidateToken(installationId);
            redirect = sendGet(archiveUri, tokenService.getInstallationToken(installationId));
        }
        try (InputStream ignored = redirect.body()) {
            if (redirect.statusCode() != 302) throw new GitHubApiUnavailableException("Cannot open the repository archive.");
            URI location = sourceArchiveLocation(redirect.headers().firstValue("Location").orElse(""), revision.fullName());
            // The temporary download URL carries its own authorization. Never attach the installation token.
            HttpResponse<InputStream> archive = httpClient.send(HttpRequest.newBuilder(location)
                    .timeout(Duration.ofMillis(Math.max(1000L, properties.getRequestTimeoutMs())))
                    .header("User-Agent", USER_AGENT).GET().build(), HttpResponse.BodyHandlers.ofInputStream());
            try (InputStream body = archive.body()) {
                if (archive.statusCode() != 200 || body == null
                        || archive.headers().firstValueAsLong("Content-Length").orElse(0) > MAX_SOURCE_ARCHIVE_BYTES) {
                    throw new GitHubApiUnavailableException("Repository archive is unavailable or too large.");
                }
                byte[] bytes = body.readNBytes(MAX_SOURCE_ARCHIVE_BYTES + 1);
                if (bytes.length > MAX_SOURCE_ARCHIVE_BYTES) throw new GitHubApiUnavailableException("Repository archive is too large.");
                return bytes;
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new GitHubApiUnavailableException("Repository archive download was interrupted.");
        } catch (IOException | IllegalArgumentException ex) {
            // A private archive URL can contain a credential, so do not include the cause or URL.
            throw new GitHubApiUnavailableException("Cannot read the repository archive.");
        }
    }

    static URI sourceArchiveLocation(String location, String fullName) {
        try {
            URI uri = URI.create(location);
            if ("https".equalsIgnoreCase(uri.getScheme()) && "codeload.github.com".equalsIgnoreCase(uri.getHost())
                    && uri.getRawUserInfo() == null && uri.getFragment() == null && (uri.getPort() == -1 || uri.getPort() == 443)
                    && uri.normalize().equals(uri) && uri.getPath().length() > fullName.length() + 2
                    && uri.getPath().regionMatches(true, 0, "/" + fullName + "/", 0, fullName.length() + 2)) {
                return uri;
            }
        } catch (IllegalArgumentException ignored) {
            // Never report the temporary URL.
        }
        throw new GitHubApiUnavailableException("Invalid repository archive location.");
    }

    private URI sourceApi() {
        URI base = validateApiBaseUrl(properties.getApiBaseUrl(), false);
        if (!"api.github.com".equalsIgnoreCase(base.getHost())) {
            throw new GitHubApiUnavailableException("Repository source requires GitHub.com.");
        }
        return base;
    }

    private static String sourceRepositoryPath(String fullName) {
        String[] names = fullName.split("/", -1);
        if (names.length != 2) throw new GitHubApiUnavailableException("Invalid repository name.");
        return "/repos/" + encodeSegment(names[0], "owner") + "/" + encodeSegment(names[1], "repo");
    }

    private String sourceJson(long installationId, String path, boolean verifiedInstallation) {
        URI base = sourceApi();
        return verifiedInstallation
                ? executeGetWithAuthRetry(installationId, path, false)
                : executeSingleGet(URI.create(base.toString() + path), path, null, false).body();
    }

    private Map<String, Object> sourceObject(long installationId, String path, boolean verifiedInstallation) {
        try {
            return objectMapper.readValue(sourceJson(installationId, path, verifiedInstallation), new TypeReference<>() {});
        } catch (IOException ex) {
            throw new GitHubApiUnavailableException("Cannot read source repository details.");
        }
    }

    private Map<String, Object> getJsonObject(long installationId, String path, boolean allowPublicUnauthenticated) {
        String body = executeGetWithAuthRetry(installationId, path, allowPublicUnauthenticated);
        try {
            Map<String, Object> result = objectMapper.readValue(body, new TypeReference<>() {});
            return result == null ? Map.of() : result;
        } catch (IOException ex) {
            throw new GitHubApiUnavailableException("Failed to parse GitHub API object");
        }
    }

    /**
     * Fetches check runs for a commit ref via {@code GET /repos/{owner}/{repo}/commits/{ref}/check-runs}.
     */
    public List<Map<String, Object>> listCheckRuns(long installationId, String owner, String repo, String ref) {
        return listCheckRuns(installationId, owner, repo, ref, false);
    }

    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> listCheckRuns(long installationId, String owner, String repo, String ref, boolean allowPublicUnauthenticated) {
        if (ref == null || ref.isBlank()) {
            throw new GitHubApiUnavailableException("Commit ref must not be blank");
        }
        String cleanRef = ref.trim();
        if (cleanRef.contains("..") || cleanRef.contains("/") || cleanRef.contains("\\")
                || cleanRef.contains("?") || cleanRef.contains("#")) {
            throw new GitHubApiUnavailableException("Invalid commit ref for GitHub check-runs request");
        }
        String path = "/repos/" + encodeSegment(owner, "owner") + "/" + encodeSegment(repo, "repo")
                + "/commits/" + URLEncoder.encode(cleanRef, StandardCharsets.UTF_8) + "/check-runs";
        String body = executeGetWithAuthRetry(installationId, path, allowPublicUnauthenticated);
        try {
            Object parsed = objectMapper.readValue(body, Object.class);
            if (parsed instanceof Map<?, ?> map) {
                Object runs = map.get("check_runs");
                if (runs instanceof List<?> list) {
                    return (List<Map<String, Object>>) list;
                }
                return List.of();
            }
            if (parsed instanceof List<?> list) {
                return (List<Map<String, Object>>) list;
            }
            return List.of();
        } catch (Exception ex) {
            throw new GitHubApiUnavailableException("Failed to parse GitHub check-runs response JSON", ex);
        }
    }

    /**
     * Fetches pull request reviews via {@code GET /repos/{owner}/{repo}/pulls/{prNumber}/reviews}.
     */
    public List<Map<String, Object>> listPullRequestReviews(long installationId, String owner, String repo, int prNumber) {
        return listPullRequestReviews(installationId, owner, repo, prNumber, false);
    }

    public List<Map<String, Object>> listPullRequestReviews(long installationId, String owner, String repo, int prNumber, boolean allowPublicUnauthenticated) {
        if (prNumber <= 0) {
            throw new GitHubApiUnavailableException("Pull request number must be positive");
        }
        String path = "/repos/" + encodeSegment(owner, "owner") + "/" + encodeSegment(repo, "repo")
                + "/pulls/" + prNumber + "/reviews";
        return getJsonList(installationId, path, allowPublicUnauthenticated);
    }

    @FunctionalInterface
    interface DnsResolver {
        InetAddress[] resolveAll(String host) throws UnknownHostException;
    }

    /**
     * SSRF-validates the configured GitHub API base URL (including DNS resolution checks for hostnames).
     *
     * <ul>
     *   <li>Rejects userinfo, query parameters, fragments, and invalid ports/hosts.</li>
     *   <li>Always rejects cloud metadata IPs/hostnames, link-local, multicast, and unspecified addresses.</li>
     *   <li>Resolves non-IP hostnames via {@link InetAddress#getAllByName(String)} and validates every
     *       resolved address against SSRF rules.</li>
     *   <li>Requires {@code https} unless {@code allowLoopbackApi=true} and the host is loopback
     *       ({@code localhost}, {@code 127.0.0.1}, {@code ::1}).</li>
     * </ul>
     */
    public static URI validateApiBaseUrl(String rawBaseUrl, boolean allowLoopbackApi) {
        return validateApiBaseUrl(rawBaseUrl, allowLoopbackApi, InetAddress::getAllByName);
    }

    static URI validateApiBaseUrl(String rawBaseUrl, boolean allowLoopbackApi, DnsResolver dnsResolver) {
        if (rawBaseUrl == null || rawBaseUrl.isBlank()) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl must not be blank");
        }

        URI uri;
        try {
            uri = new URI(rawBaseUrl.strip());
        } catch (URISyntaxException ex) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl is not a valid URI");
        }

        if (uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl must not contain userinfo, query, or fragment");
        }

        int port = uri.getPort();
        if (port != -1 && (port <= 0 || port > 65535)) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl port is out of range");
        }

        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl must include a valid host");
        }

        String normalized = OutboundIpPolicy.normalizeHost(host);
        if (normalized.isEmpty() || normalized.contains("%") || OutboundIpPolicy.hasWhitespaceOrControl(normalized)) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl contains an invalid host");
        }

        if (OutboundIpPolicy.BLOCKED_METADATA_HOSTS.contains(normalized)) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl targets a forbidden metadata host");
        }

        boolean isIpv4Literal = OutboundIpPolicy.IPV4_LITERAL.matcher(normalized).matches();
        boolean isIpv6Literal = OutboundIpPolicy.isIpv6Literal(normalized);
        if (!isIpv4Literal && !isIpv6Literal && OutboundIpPolicy.NON_CANONICAL_NUMERIC_HOST.matcher(normalized).matches()) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl uses a non-canonical numeric host");
        }
        if (isIpv4Literal && OutboundIpPolicy.hasLeadingZeroOctet(normalized)) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl IPv4 octets must not contain leading zeros");
        }

        boolean loopbackHost = OutboundIpPolicy.isLoopbackHostname(normalized);
        if (isIpv4Literal || isIpv6Literal) {
            InetAddress address;
            try {
                address = InetAddress.getByName(normalized);
            } catch (UnknownHostException ex) {
                throw new GitHubApiUnavailableException("GitHub apiBaseUrl contains an invalid IP address");
            }
            boolean ipv4MappedInput = OutboundIpPolicy.isIpv4MappedInput(normalized, address);
            validateAddress(address, allowLoopbackApi, ipv4MappedInput);
            loopbackHost = address.isLoopbackAddress() && !ipv4MappedInput;
        } else {
            if (loopbackHost && !allowLoopbackApi) {
                throw new GitHubApiUnavailableException("GitHub apiBaseUrl loopback host is not permitted");
            }
            try {
                InetAddress[] resolvedAddresses = dnsResolver.resolveAll(normalized);
                if (resolvedAddresses != null) {
                    for (InetAddress resolved : resolvedAddresses) {
                        validateAddress(resolved, allowLoopbackApi, false);
                    }
                }
            } catch (UnknownHostException ignored) {
                // Defer unreachable/offline DNS failures to HTTP transport -> 503 GITHUB_API_UNAVAILABLE.
            }
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if ("https".equals(scheme)) {
            return stripTrailingSlash(uri);
        }
        if ("http".equals(scheme) && allowLoopbackApi && loopbackHost) {
            return stripTrailingSlash(uri);
        }
        throw new GitHubApiUnavailableException("GitHub apiBaseUrl must use https");
    }

    private List<Map<String, Object>> getJsonList(long installationId, String pathAndQuery, boolean allowPublicUnauthenticated) {
        String body = executeGetWithAuthRetry(installationId, pathAndQuery, allowPublicUnauthenticated);
        try {
            return objectMapper.readValue(body, new TypeReference<>() {});
        } catch (Exception ex) {
            throw new GitHubApiUnavailableException("Failed to parse GitHub API JSON array response", ex);
        }
    }

    private String executeGetWithAuthRetry(long installationId, String pathAndQuery, boolean allowPublicUnauthenticated) {
        boolean usePublicUnauthenticated = !properties.isEnabled() && allowPublicUnauthenticated;
        if (!properties.isEnabled() && !usePublicUnauthenticated) {
            throw new GitHubApiUnavailableException("GitHub App integration is disabled");
        }
        boolean effectiveAllowLoopback = isEffectiveAllowLoopbackApi(properties, environment);
        URI baseUri = validateApiBaseUrl(properties.getApiBaseUrl(), effectiveAllowLoopback);
        URI targetUri = URI.create(baseUri.toString() + pathAndQuery);

        if (usePublicUnauthenticated) {
            return executeSingleGet(targetUri, pathAndQuery, null, false).body();
        }

        String token = tokenService.getInstallationToken(installationId);
        AttemptOutcome attempt = executeSingleGet(targetUri, pathAndQuery, token, true);
        if (attempt.needsAuthRetry()) {
            tokenService.invalidateToken(installationId);
            String refreshedToken = tokenService.getInstallationToken(installationId);
            attempt = executeSingleGet(targetUri, pathAndQuery, refreshedToken, false);
        }
        return attempt.body();
    }

    private AttemptOutcome executeSingleGet(URI targetUri, String pathAndQuery, String token, boolean retryOn401) {
        IntegrationCircuitBreaker.AcquireResult permit = null;
        long callStartNanos = System.nanoTime();
        if (circuitBreaker != null) {
            permit = circuitBreaker.tryAcquire();
            if (!permit.isAllowed()) {
                throw new GitHubApiUnavailableException("GitHub API circuit breaker is OPEN");
            }
        }

        try {
            HttpResponse<InputStream> response;
            try {
                response = sendGet(targetUri, token);
            } catch (GitHubApiUnavailableException ex) {
                if (ex.getCause() instanceof IOException) {
                    recordFailure(permit, callStartNanos);
                } else {
                    recordNeutral(permit, callStartNanos);
                }
                throw ex;
            }

            int status = response.statusCode();
            if (retryOn401 && status == 401) {
                drainQuietly(response);
                // Release neutral permit before refreshing token to avoid self-blocking on HALF_OPEN / bulkhead.
                recordNeutral(permit, callStartNanos);
                return new AttemptOutcome(true, null);
            }

            HttpHeaders headers = response.headers();
            String body;
            try {
                body = readBoundedBody(response, MAX_RESPONSE_BYTES);
            } catch (GitHubApiUnavailableException ex) {
                if (ex.getCause() instanceof IOException) {
                    recordFailure(permit, callStartNanos);
                } else {
                    recordNeutral(permit, callStartNanos);
                }
                throw ex;
            }

            if (status >= 200 && status < 300) {
                recordSuccess(permit, callStartNanos);
                checkRateLimitHeaderWarning(headers);
                return new AttemptOutcome(false, body);
            }

            Long retryAfter = extractRetryAfterSeconds(headers, clock.instant());
            if (isRateLimited(status, headers, body)) {
                recordFailure(permit, callStartNanos);
                log.warn("GitHub API rate-limited (HTTP {}, retryAfterSeconds={}) on {}", status, retryAfter, pathAndQuery);
                throw new GitHubApiUnavailableException("GitHub API rate limit exceeded (HTTP " + status + ")", retryAfter);
            }

            if (status >= 500) {
                recordFailure(permit, callStartNanos);
                log.warn("GitHub API server error HTTP {} on {}", status, pathAndQuery);
                throw new GitHubApiUnavailableException("GitHub API returned server error HTTP " + status, retryAfter);
            }

            recordNeutral(permit, callStartNanos);
            log.warn("GitHub API request failed with HTTP {} on {}", status, pathAndQuery);
            throw new GitHubApiUnavailableException("GitHub API request failed with HTTP " + status, retryAfter);
        } finally {
            recordNeutral(permit, callStartNanos);
        }
    }

    private void recordSuccess(IntegrationCircuitBreaker.AcquireResult permit, long startNanos) {
        if (circuitBreaker != null && permit != null) {
            circuitBreaker.recordSuccess(permit, System.nanoTime() - startNanos);
        }
    }

    private void recordFailure(IntegrationCircuitBreaker.AcquireResult permit, long startNanos) {
        if (circuitBreaker != null && permit != null) {
            circuitBreaker.recordFailure(permit, System.nanoTime() - startNanos);
        }
    }

    private void recordNeutral(IntegrationCircuitBreaker.AcquireResult permit, long startNanos) {
        if (circuitBreaker != null && permit != null) {
            circuitBreaker.recordNeutral(permit, System.nanoTime() - startNanos);
        }
    }

    private record AttemptOutcome(boolean needsAuthRetry, String body) {
    }

    private HttpResponse<InputStream> sendGet(URI targetUri, String installationToken) {
        long requestMs = Math.max(1000L, properties.getRequestTimeoutMs());
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetUri)
                .timeout(Duration.ofMillis(requestMs))
                .header("Accept", ACCEPT_HEADER)
                .header("X-GitHub-Api-Version", API_VERSION)
                .header("User-Agent", USER_AGENT);
        if (installationToken != null && !installationToken.isBlank()) {
            builder.header("Authorization", "Bearer " + installationToken);
        }
        HttpRequest request = builder.GET().build();

        try {
            return httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new GitHubApiUnavailableException("Interrupted while calling GitHub API", ex);
        } catch (IOException ex) {
            log.warn("GitHub API network/timeout error on {}: {}", targetUri.getPath(), ex.getMessage());
            throw new GitHubApiUnavailableException("GitHub API network or timeout error", ex);
        }
    }

    private void checkRateLimitHeaderWarning(HttpHeaders headers) {
        Optional<String> remaining = headers.firstValue("X-RateLimit-Remaining");
        if (remaining.isPresent()) {
            try {
                if (Long.parseLong(remaining.get().trim()) <= 5L) {
                    log.warn("GitHub API rate limit remaining is low: {}", remaining.get().trim());
                }
            } catch (NumberFormatException ignored) {
            }
        }
    }

    static boolean isRateLimited(int status, HttpHeaders headers, String body) {
        if (status == 429) {
            return true;
        }
        if (status == 403) {
            Optional<String> remaining = headers.firstValue("X-RateLimit-Remaining");
            if (remaining.isPresent() && "0".equals(remaining.get().trim())) {
                return true;
            }
            if (headers.firstValue("Retry-After").isPresent()) {
                return true;
            }
            if (body != null && body.toLowerCase(Locale.ROOT).contains("rate limit")) {
                return true;
            }
        }
        return false;
    }

    static Long extractRetryAfterSeconds(HttpHeaders headers, Instant now) {
        Optional<String> retryAfter = headers.firstValue("Retry-After");
        if (retryAfter.isPresent()) {
            try {
                long seconds = Long.parseLong(retryAfter.get().trim());
                if (seconds >= 0) {
                    return seconds;
                }
            } catch (NumberFormatException ignored) {
            }
        }
        Optional<String> reset = headers.firstValue("X-RateLimit-Reset");
        if (reset.isPresent()) {
            try {
                long resetEpoch = Long.parseLong(reset.get().trim());
                long delta = resetEpoch - now.getEpochSecond();
                return Math.max(0L, delta);
            } catch (NumberFormatException ignored) {
            }
        }
        return null;
    }

    static String readBoundedBody(HttpResponse<InputStream> response, int maxBytes) {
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
                if (total > maxBytes) {
                    throw new GitHubApiUnavailableException("GitHub API response exceeded maximum allowed size");
                }
                out.write(buffer, 0, read);
            }
            return out.toString(StandardCharsets.UTF_8);
        } catch (IOException ex) {
            throw new GitHubApiUnavailableException("Failed to read GitHub API response body", ex);
        }
    }

    private static void drainQuietly(HttpResponse<InputStream> response) {
        try (InputStream in = response.body()) {
            if (in == null) {
                return;
            }
            byte[] buffer = new byte[4096];
            int remaining = MAX_DRAIN_BYTES;
            while (remaining > 0) {
                int read = in.read(buffer, 0, Math.min(buffer.length, remaining));
                if (read == -1) {
                    break;
                }
                remaining -= read;
            }
        } catch (IOException ignored) {
        }
    }

    private static String encodeSegment(String segment, String name) {
        if (segment == null || segment.isBlank()) {
            throw new GitHubApiUnavailableException("GitHub repository " + name + " must not be blank");
        }
        String trimmed = segment.trim();
        if (".".equals(trimmed) || "..".equals(trimmed) || !SAFE_SEGMENT.matcher(trimmed).matches()) {
            throw new GitHubApiUnavailableException("Invalid GitHub repository " + name);
        }
        return URLEncoder.encode(trimmed, StandardCharsets.UTF_8);
    }

    private static void validateAddress(InetAddress address, boolean allowLoopbackApi, boolean ipv4MappedInputLiteral) {
        String violation = OutboundIpPolicy.checkAddressViolation(
                address, ipv4MappedInputLiteral, allowLoopbackApi, false);
        if (violation != null) {
            throw new GitHubApiUnavailableException("GitHub apiBaseUrl " + violation);
        }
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
