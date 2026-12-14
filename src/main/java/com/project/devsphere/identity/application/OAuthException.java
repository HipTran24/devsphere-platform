package com.project.devsphere.identity.application;

import org.springframework.http.HttpStatus;

import java.util.Objects;

/**
 * Domain/application exception for OAuth2 PKCE handshake, identity linking, and user self-profile operations.
 */
public class OAuthException extends RuntimeException {

    private final HttpStatus status;
    private final String code;

    public OAuthException(HttpStatus status, String code, String message) {
        super(message);
        this.status = Objects.requireNonNull(status, "status must not be null");
        this.code = Objects.requireNonNull(code, "code must not be null");
    }

    public OAuthException(HttpStatus status, String code, String message, Throwable cause) {
        super(message, cause);
        this.status = Objects.requireNonNull(status, "status must not be null");
        this.code = Objects.requireNonNull(code, "code must not be null");
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    public static OAuthException notConfigured(String message) {
        return new OAuthException(HttpStatus.SERVICE_UNAVAILABLE, "OAUTH_NOT_CONFIGURED", message);
    }

    public static OAuthException stateInvalid(String message) {
        return new OAuthException(HttpStatus.UNAUTHORIZED, "OAUTH_STATE_INVALID", message);
    }

    public static OAuthException emailUnverified(String message) {
        return new OAuthException(HttpStatus.FORBIDDEN, "EMAIL_UNVERIFIED", message);
    }

    public static OAuthException accountLocked(String message) {
        return new OAuthException(HttpStatus.LOCKED, "ACCOUNT_LOCKED", message);
    }

    public static OAuthException accountConflict(String message) {
        return new OAuthException(HttpStatus.CONFLICT, "OAUTH_ACCOUNT_CONFLICT", message);
    }

    public static OAuthException versionConflict(String message) {
        return new OAuthException(HttpStatus.CONFLICT, "VERSION_CONFLICT", message);
    }

    public static OAuthException lastAuthMethod(String message) {
        return new OAuthException(HttpStatus.CONFLICT, "LAST_AUTH_METHOD", message);
    }

    public static OAuthException notFound(String code, String message) {
        return new OAuthException(HttpStatus.NOT_FOUND, code, message);
    }

    public static OAuthException validationFailed(String message) {
        return new OAuthException(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", message);
    }

    public static OAuthException providerError(String message) {
        return new OAuthException(HttpStatus.BAD_GATEWAY, "OAUTH_PROVIDER_ERROR", message);
    }

    public static OAuthException providerError(String message, Throwable cause) {
        return new OAuthException(HttpStatus.BAD_GATEWAY, "OAUTH_PROVIDER_ERROR", message, cause);
    }
}
