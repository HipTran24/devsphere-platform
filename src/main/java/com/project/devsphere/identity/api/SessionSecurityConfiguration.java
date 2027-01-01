package com.project.devsphere.identity.api;

import com.project.devsphere.identity.application.DistributedRateLimiter;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.operations.infrastructure.redis.RedisRespClient;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.csrf.XorCsrfTokenRequestAttributeHandler;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class SessionSecurityConfiguration {

    private static final PathPatternRequestMatcher.Builder ROUTES = PathPatternRequestMatcher.withDefaults();
    private static final RequestMatcher LIST_SESSIONS = ROUTES.matcher(HttpMethod.GET, "/api/v1/auth/sessions");
    private static final RequestMatcher REVOKE_SESSION = ROUTES.matcher(HttpMethod.DELETE, "/api/v1/auth/sessions/{familyId}");
    private static final RequestMatcher CURRENT_USER = ROUTES.matcher(HttpMethod.GET, "/api/v1/auth/me");
    private static final RequestMatcher ADMIN_ENDPOINTS = ROUTES.matcher("/api/v1/admin/**");
    private static final RequestMatcher ADMIN_PATCH_ENDPOINTS = ROUTES.matcher(HttpMethod.PATCH, "/api/v1/admin/**");
    private static final RequestMatcher ADMIN_POST_ENDPOINTS = ROUTES.matcher(HttpMethod.POST, "/api/v1/admin/**");
    private static final RequestMatcher OPERATIONS_ADMIN_ENDPOINTS = ROUTES.matcher("/api/v1/admin/operations/**");
    private static final RequestMatcher WORKSPACE_ENDPOINTS = ROUTES.matcher("/api/v1/workspaces/**");
    private static final RequestMatcher WORKSPACE_POST_ENDPOINTS = ROUTES.matcher(HttpMethod.POST, "/api/v1/workspaces/**");
    private static final RequestMatcher WORKSPACE_PUT_ENDPOINTS = ROUTES.matcher(HttpMethod.PUT, "/api/v1/workspaces/**");
    private static final RequestMatcher WORKSPACE_PATCH_ENDPOINTS = ROUTES.matcher(HttpMethod.PATCH, "/api/v1/workspaces/**");
    private static final RequestMatcher WORKSPACE_DELETE_ENDPOINTS = ROUTES.matcher(HttpMethod.DELETE, "/api/v1/workspaces/**");
    private static final RequestMatcher PROJECT_INVITATION_ENDPOINTS = ROUTES.matcher("/api/v1/project-invitations/**");
    private static final RequestMatcher PROJECT_INVITATION_POST_ENDPOINTS = new OrRequestMatcher(
            ROUTES.matcher(HttpMethod.POST, "/api/v1/project-invitations/{id}/accept"),
            ROUTES.matcher(HttpMethod.POST, "/api/v1/project-invitations/{id}/decline"));
    private static final RequestMatcher CLIENT_PORTAL_ENDPOINTS = ROUTES.matcher("/api/v1/client-portal/**");
    private static final RequestMatcher CLIENT_PORTAL_POST_ENDPOINTS = ROUTES.matcher(HttpMethod.POST, "/api/v1/client-portal/**");
    private static final RequestMatcher CLIENT_PORTAL_PUT_ENDPOINTS = ROUTES.matcher(HttpMethod.PUT, "/api/v1/client-portal/**");
    private static final RequestMatcher CLIENT_PORTAL_PATCH_ENDPOINTS = ROUTES.matcher(HttpMethod.PATCH, "/api/v1/client-portal/**");
    private static final RequestMatcher NOTIFICATION_ROOT_ENDPOINT = ROUTES.matcher("/api/v1/notifications");
    private static final RequestMatcher NOTIFICATION_ENDPOINTS = ROUTES.matcher("/api/v1/notifications/**");
    private static final RequestMatcher NOTIFICATION_PATCH_ENDPOINTS = ROUTES.matcher(HttpMethod.PATCH, "/api/v1/notifications/**");
    private static final RequestMatcher NOTIFICATION_POST_ENDPOINTS = ROUTES.matcher(HttpMethod.POST, "/api/v1/notifications/**");
    private static final RequestMatcher USER_ME_ROOT_ENDPOINT = ROUTES.matcher("/api/v1/users/me");
    private static final RequestMatcher USER_ME_ENDPOINTS = ROUTES.matcher("/api/v1/users/me/**");
    private static final RequestMatcher USER_ME_PATCH_ENDPOINT = ROUTES.matcher(HttpMethod.PATCH, "/api/v1/users/me");
    private static final RequestMatcher USER_ME_AVATAR_POST_ENDPOINT = ROUTES.matcher(HttpMethod.POST, "/api/v1/users/me/avatar");
    private static final RequestMatcher USER_AVATAR_GET_ENDPOINT = ROUTES.matcher(HttpMethod.GET, "/api/v1/users/*/avatar");
    private static final RequestMatcher USER_ME_DELETE_ENDPOINTS = ROUTES.matcher(HttpMethod.DELETE, "/api/v1/users/me/**");
    private static final RequestMatcher GITHUB_OAUTH_START = ROUTES.matcher(HttpMethod.GET, "/api/v1/auth/github/start");
    private static final RequestMatcher ACTUATOR_PUBLIC_HEALTH = new OrRequestMatcher(
            ROUTES.matcher(HttpMethod.GET, "/actuator/health"),
            ROUTES.matcher(HttpMethod.GET, "/actuator/health/liveness"),
            ROUTES.matcher(HttpMethod.GET, "/actuator/health/readiness"));
    private static final RequestMatcher ACTUATOR_ENDPOINTS = ROUTES.matcher("/actuator/**");
    private static final RequestMatcher WS_ENDPOINTS = new OrRequestMatcher(
            ROUTES.matcher("/ws"),
            ROUTES.matcher("/ws/**"));
    private static final RequestMatcher BEARER_ENDPOINTS =
            new OrRequestMatcher(CURRENT_USER, LIST_SESSIONS, REVOKE_SESSION, ADMIN_ENDPOINTS, WORKSPACE_ENDPOINTS,
                    PROJECT_INVITATION_ENDPOINTS, CLIENT_PORTAL_ENDPOINTS, NOTIFICATION_ROOT_ENDPOINT, NOTIFICATION_ENDPOINTS,
                    USER_ME_ROOT_ENDPOINT, USER_ME_ENDPOINTS, USER_AVATAR_GET_ENDPOINT, GITHUB_OAUTH_START, ACTUATOR_ENDPOINTS);

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            SessionService sessionService,
            ObjectProvider<DistributedRateLimiter> rateLimiterProvider,
            @Value("${devsphere.security.rate-limit.enabled:true}") boolean rateLimitEnabled,
            @Value("${devsphere.security.rate-limit.auth-per-ip-5m:120}") int authRateLimitPerIp5m,
            @Value("${devsphere.security.rate-limit.webhook-per-ip-5m:120}") int webhookRateLimitPerIp5m,
            @Value("${devsphere.security.rate-limit.trust-forwarded-for:false}") boolean trustForwardedFor) throws Exception {

        DistributedRateLimiter rateLimiter = rateLimiterProvider.getIfAvailable(
                () -> new DistributedRateLimiter((RedisRespClient) null));
        PublicEndpointRateLimitFilter rateLimitFilter = new PublicEndpointRateLimitFilter(
                rateLimiter, rateLimitEnabled, authRateLimitPerIp5m, webhookRateLimitPerIp5m, trustForwardedFor);

        CookieCsrfTokenRepository csrfTokenRepository = new CookieCsrfTokenRepository();
        csrfTokenRepository.setCookieName("__Host-devsphere-csrf");
        csrfTokenRepository.setCookieCustomizer(customizer -> customizer
                .path("/")
                .httpOnly(true)
                .secure(true)
                .sameSite("Lax"));

        XorCsrfTokenRequestAttributeHandler csrfTokenRequestHandler = new XorCsrfTokenRequestAttributeHandler();

        http
            .cors(cors -> cors.configurationSource(corsConfigurationSource()))
            .csrf(csrf -> csrf
                .csrfTokenRepository(csrfTokenRepository)
                .csrfTokenRequestHandler(csrfTokenRequestHandler)
                .ignoringRequestMatchers(
                    REVOKE_SESSION,
                    ROUTES.matcher(HttpMethod.PUT, "/api/v1/admin/ai/providers"),
                    ROUTES.matcher(HttpMethod.PUT, "/api/v1/admin/ai/**"),
                    ROUTES.matcher(HttpMethod.DELETE, "/api/v1/admin/ai/**"),
                    ROUTES.matcher(HttpMethod.PUT, "/api/v1/users/me/ai/provider"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/users/me/ai/provider/test"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/users/me/ai/**"),
                    ROUTES.matcher(HttpMethod.PUT, "/api/v1/users/me/ai/**"),
                    ADMIN_PATCH_ENDPOINTS,
                    ADMIN_POST_ENDPOINTS,
                    WORKSPACE_POST_ENDPOINTS,
                    WORKSPACE_PUT_ENDPOINTS,
                    WORKSPACE_PATCH_ENDPOINTS,
                    WORKSPACE_DELETE_ENDPOINTS,
                    PROJECT_INVITATION_POST_ENDPOINTS,
                    CLIENT_PORTAL_POST_ENDPOINTS,
                    CLIENT_PORTAL_PUT_ENDPOINTS,
                    CLIENT_PORTAL_PATCH_ENDPOINTS,
                    NOTIFICATION_PATCH_ENDPOINTS,
                    NOTIFICATION_POST_ENDPOINTS,
                    USER_ME_PATCH_ENDPOINT,
                    USER_ME_AVATAR_POST_ENDPOINT,
                    USER_ME_DELETE_ENDPOINTS,
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/register"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/verify-email"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/verification/resend"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/forgot-password"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/forgot-password/verify"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/auth/reset-password"),
                    ROUTES.matcher(HttpMethod.POST, "/api/v1/github/webhook"),
                    WS_ENDPOINTS
                )
            )
            .sessionManagement(session -> session
                .sessionCreationPolicy(SessionCreationPolicy.STATELESS)
            )
            .headers(headers -> headers
                .contentTypeOptions(Customizer.withDefaults())
                .frameOptions(frame -> frame.deny())
                .referrerPolicy(referrer -> referrer.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
                .addHeaderWriter(new StaticHeadersWriter("Permissions-Policy", "geolocation=(), microphone=(), camera=()"))
            )
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable)
            .logout(AbstractHttpConfigurer::disable)
            .requestCache(AbstractHttpConfigurer::disable)
            .exceptionHandling(exceptions -> exceptions
                .authenticationEntryPoint((request, response, failure) ->
                        writeProblem(response, HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized", "AUTH_INVALID"))
                .accessDeniedHandler((request, response, failure) ->
                        writeProblem(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden", "ACCESS_DENIED"))
            )
            .authorizeHttpRequests(auth -> auth
                .requestMatchers(HttpMethod.POST, "/api/v1/github/webhook").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/register").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/verify-email").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/verification/resend").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/forgot-password").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/forgot-password/verify").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/reset-password").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/login").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/refresh").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/logout").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/auth/csrf").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/auth/google/start").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/auth/google/callback").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/auth/github/callback").permitAll()
                .requestMatchers(WS_ENDPOINTS).permitAll()
                .requestMatchers(ACTUATOR_PUBLIC_HEALTH).permitAll()
                .requestMatchers(ACTUATOR_ENDPOINTS).hasRole("ADMIN")
                .requestMatchers(OPERATIONS_ADMIN_ENDPOINTS).hasRole("ADMIN")
                .requestMatchers(ADMIN_ENDPOINTS).hasRole("ADMIN")
                .requestMatchers(BEARER_ENDPOINTS).authenticated()
                .requestMatchers("/api/**").denyAll()
                .anyRequest().permitAll()
            )
            .addFilterBefore(
                rateLimitFilter,
                CsrfFilter.class
            )
            .addFilterBefore(
                new SessionBearerAuthenticationFilter(sessionService),
                UsernamePasswordAuthenticationFilter.class
            );

        return http.build();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOriginPatterns(List.of(
                "http://localhost:3000",
                "http://127.0.0.1:3000",
                "http://localhost:3200",
                "http://127.0.0.1:3200"
        ));
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of(
                "Authorization",
                "X-CSRF-TOKEN",
                "X-DevSphere-Tab",
                "X-DevSphere-Remember",
                "Content-Type",
                "Accept",
                "Origin",
                "X-Requested-With"
        ));
        config.setExposedHeaders(List.of("Set-Cookie", "X-CSRF-TOKEN"));
        config.setAllowCredentials(true);
        config.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }

    private static void writeProblem(HttpServletResponse response, int status, String title, String code) throws IOException {
        response.setStatus(status);
        if (status == HttpServletResponse.SC_UNAUTHORIZED) {
            response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
        }
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.getWriter().write("{\"code\":\"" + code + "\",\"status\":" + status + ",\"title\":\"" + title + "\"}");
    }

    private static final class SessionBearerAuthenticationFilter extends OncePerRequestFilter {

        private static final String BEARER_PREFIX = "Bearer ";

        private final SessionService sessionService;

        SessionBearerAuthenticationFilter(SessionService sessionService) {
            this.sessionService = sessionService;
        }

        @Override
        protected boolean shouldNotFilter(HttpServletRequest request) {
            return !BEARER_ENDPOINTS.matches(request);
        }

        @Override
        protected void doFilterInternal(
                HttpServletRequest request,
                HttpServletResponse response,
                FilterChain filterChain) throws ServletException, IOException {

            List<String> authHeaders = Collections.list(request.getHeaders(HttpHeaders.AUTHORIZATION));
            if (authHeaders.size() == 1) {
                String header = authHeaders.get(0).trim();
                if (header.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length())) {
                    String candidateToken = header.substring(BEARER_PREFIX.length()).trim();
                    if (!candidateToken.isEmpty() && !candidateToken.contains(" ") && !candidateToken.contains(",")) {
                        Optional<SessionService.Principal> principalOptional = sessionService.authenticate(candidateToken);
                        if (principalOptional.isPresent()) {
                            SessionService.Principal principal = principalOptional.get();
                            SecurityContext context = SecurityContextHolder.createEmptyContext();
                            String role = principal.systemRole() == null ? "USER" : principal.systemRole().trim().toUpperCase(Locale.ROOT);
                            List<GrantedAuthority> authorities = List.of(
                                    new SimpleGrantedAuthority("ROLE_" + role),
                                    new SimpleGrantedAuthority(role)
                            );
                            context.setAuthentication(
                                    UsernamePasswordAuthenticationToken.authenticated(principal, null, authorities)
                            );
                            SecurityContextHolder.setContext(context);
                        }
                    }
                }
            }

            filterChain.doFilter(request, response);
        }
    }
}
