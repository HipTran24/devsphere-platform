package com.project.devsphere.identity.api;

import com.project.devsphere.identity.application.OAuthException;
import com.project.devsphere.identity.application.OAuthService;
import com.project.devsphere.identity.application.SessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/**
 * OAuth2 PKCE handshake endpoints for Google login and GitHub identity linking.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class OAuthController {

    private static final String REFRESH_COOKIE_NAME = "__Secure-devsphere-refresh";
    private static final String AUTH_PATH = "/api/v1/auth";

    private final OAuthService oauthService;

    public OAuthController(OAuthService oauthService) {
        this.oauthService = Objects.requireNonNull(oauthService, "oauthService must not be null");
    }

    public record GoogleCallbackResponse(
            String accessToken,
            Instant expiresAt,
            boolean newAccount,
            OAuthService.AuthenticatedUserSummary user) {

        @Override
        public String toString() {
            return "GoogleCallbackResponse[expiresAt=" + expiresAt + ", newAccount=" + newAccount + ", user=" + user + "]";
        }
    }

    @GetMapping("/google/start")
    public ResponseEntity<OAuthService.OAuthStartResult> startGoogle() {
        OAuthService.OAuthStartResult result = oauthService.startGoogleLogin();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(result);
    }

    @GetMapping("/google/callback")
    public ResponseEntity<GoogleCallbackResponse> googleCallback(
            @RequestParam(value = "code", required = false) String code,
            @RequestParam(value = "state", required = false) String state) {
        OAuthService.GoogleLoginResult result = oauthService.completeGoogleCallback(code, state);
        ResponseCookie refreshCookie = buildRefreshCookie(result.refreshToken(), result.refreshExpiresAt());
        GoogleCallbackResponse body = new GoogleCallbackResponse(
                result.accessToken(),
                result.expiresAt(),
                result.newAccount(),
                result.user()
        );
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, refreshCookie.toString())
                .cacheControl(CacheControl.noStore())
                .body(body);
    }

    @GetMapping("/github/start")
    public ResponseEntity<OAuthService.OAuthStartResult> startGitHub(
            @AuthenticationPrincipal SessionService.Principal principal) {
        OAuthService.OAuthStartResult result = oauthService.startGitHubLink(principal);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(result);
    }

    @GetMapping("/github/callback")
    public ResponseEntity<OAuthService.GitHubLinkResult> githubCallback(
            @RequestParam(value = "code", required = false) String code,
            @RequestParam(value = "state", required = false) String state) {
        OAuthService.GitHubLinkResult result = oauthService.completeGitHubCallback(code, state);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(result);
    }

    @ExceptionHandler(OAuthException.class)
    public ResponseEntity<ProblemDetail> handleOAuthException(OAuthException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setTitle(ex.getStatus().getReasonPhrase());
        problem.setProperty("code", ex.getCode());
        return ResponseEntity.status(ex.getStatus())
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, ex.getMessage());
        problem.setTitle(HttpStatus.FORBIDDEN.getReasonPhrase());
        problem.setProperty("code", "ACCESS_DENIED");
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler({
            MethodArgumentNotValidException.class,
            HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class,
            MissingServletRequestParameterException.class
    })
    public ResponseEntity<ProblemDetail> handleValidationExceptions() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Invalid request.");
        problem.setTitle(HttpStatus.BAD_REQUEST.getReasonPhrase());
        problem.setProperty("code", "VALIDATION_FAILED");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    private static ResponseCookie buildRefreshCookie(String tokenValue, Instant expiresAt) {
        long maxAgeSeconds = Math.max(0, Duration.between(Instant.now(), expiresAt).toSeconds());
        return ResponseCookie.from(REFRESH_COOKIE_NAME, tokenValue)
                .httpOnly(true)
                .secure(true)
                .sameSite("Lax")
                .path(AUTH_PATH)
                .maxAge(maxAgeSeconds)
                .build();
    }
}
