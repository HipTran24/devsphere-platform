package com.project.devsphere.identity.api;

import com.project.devsphere.identity.application.DistributedRateLimiter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Duration;
import java.util.Objects;

/**
 * IP-based brute-force rate limiter for public authentication and GitHub webhook endpoints.
 *
 * <p>Uses {@link HttpServletRequest#getRemoteAddr()} by default and never trusts arbitrary spoofed
 * {@code X-Forwarded-For} headers unless explicitly enabled.</p>
 */
public class PublicEndpointRateLimitFilter extends OncePerRequestFilter {

    private static final Duration WINDOW = Duration.ofMinutes(5);
    private static final String AUTH_BUCKET = "auth-ip";
    private static final String WEBHOOK_BUCKET = "webhook-ip";

    private static final PathPatternRequestMatcher.Builder ROUTES = PathPatternRequestMatcher.withDefaults();
    private static final RequestMatcher AUTH_PUBLIC_ENDPOINTS = new OrRequestMatcher(
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/login"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/register"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/verify-email"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/verification/resend"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/forgot-password"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/forgot-password/verify"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/reset-password"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/refresh"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/logout"),
            ROUTES.matcher(HttpMethod.GET, "/api/v1/auth/google/start"),
            ROUTES.matcher(HttpMethod.GET, "/api/v1/auth/google/callback"),
            ROUTES.matcher(HttpMethod.GET, "/api/v1/auth/github/callback")
    );
    private static final RequestMatcher WEBHOOK_ENDPOINTS =
            ROUTES.matcher(HttpMethod.POST, "/api/v1/github/webhook");

    private final DistributedRateLimiter rateLimiter;
    private final boolean enabled;
    private final int authPerIp5m;
    private final int webhookPerIp5m;
    private final boolean trustForwardedFor;

    public PublicEndpointRateLimitFilter(
            DistributedRateLimiter rateLimiter,
            boolean enabled,
            int authPerIp5m,
            int webhookPerIp5m) {
        this(rateLimiter, enabled, authPerIp5m, webhookPerIp5m, false);
    }

    public PublicEndpointRateLimitFilter(
            DistributedRateLimiter rateLimiter,
            boolean enabled,
            int authPerIp5m,
            int webhookPerIp5m,
            boolean trustForwardedFor) {
        this.rateLimiter = Objects.requireNonNull(rateLimiter, "rateLimiter must not be null");
        this.enabled = enabled;
        this.authPerIp5m = Math.max(1, authPerIp5m);
        this.webhookPerIp5m = Math.max(1, webhookPerIp5m);
        this.trustForwardedFor = trustForwardedFor;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled) {
            return true;
        }
        return !AUTH_PUBLIC_ENDPOINTS.matches(request) && !WEBHOOK_ENDPOINTS.matches(request);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {

        String bucket;
        int limit;
        if (WEBHOOK_ENDPOINTS.matches(request)) {
            bucket = WEBHOOK_BUCKET;
            limit = webhookPerIp5m;
        } else {
            bucket = AUTH_BUCKET;
            limit = authPerIp5m;
        }

        String peer = resolveClientPeer(request);
        Duration retryAfter = rateLimiter.retryAfter(bucket, peer, limit, WINDOW);
        if (!retryAfter.isZero()) {
            long retrySeconds = Math.max(1L, retryAfter.toSeconds() + (retryAfter.getNano() > 0 ? 1L : 0L));
            response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
            response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(retrySeconds));
            response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
            response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
            response.getWriter().write(
                    "{\"type\":\"about:blank\",\"title\":\"Too Many Requests\",\"status\":429,"
                            + "\"detail\":\"Rate limit exceeded. Try again later.\",\"code\":\"RATE_LIMITED\"}"
            );
            return;
        }

        filterChain.doFilter(request, response);
    }

    String resolveClientPeer(HttpServletRequest request) {
        if (trustForwardedFor) {
            String forwarded = request.getHeader("X-Forwarded-For");
            if (forwarded != null && !forwarded.isBlank()) {
                int comma = forwarded.indexOf(',');
                String first = (comma >= 0 ? forwarded.substring(0, comma) : forwarded).strip();
                if (!first.isEmpty() && first.length() <= 128) {
                    return first;
                }
            }
        }
        String remoteAddr = request.getRemoteAddr();
        return (remoteAddr == null || remoteAddr.isBlank()) ? "unknown" : remoteAddr.strip();
    }
}
