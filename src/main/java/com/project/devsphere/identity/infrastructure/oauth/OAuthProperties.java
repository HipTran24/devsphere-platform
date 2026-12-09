package com.project.devsphere.identity.infrastructure.oauth;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration properties for OAuth2 PKCE authentication and identity linking
 * ({@code devsphere.auth.oauth.*}).
 */
@ConfigurationProperties(prefix = "devsphere.auth.oauth")
public class OAuthProperties {

    private boolean allowLoopback = false;
    private long connectTimeoutMs = 5000L;
    private long requestTimeoutMs = 10000L;
    private long stateTtlSeconds = 600L;
    private Google google = new Google();
    private GitHub github = new GitHub();

    public boolean isAllowLoopback() {
        return allowLoopback;
    }

    public void setAllowLoopback(boolean allowLoopback) {
        this.allowLoopback = allowLoopback;
    }

    public long getConnectTimeoutMs() {
        return connectTimeoutMs;
    }

    public void setConnectTimeoutMs(long connectTimeoutMs) {
        this.connectTimeoutMs = connectTimeoutMs;
    }

    public long getRequestTimeoutMs() {
        return requestTimeoutMs;
    }

    public void setRequestTimeoutMs(long requestTimeoutMs) {
        this.requestTimeoutMs = requestTimeoutMs;
    }

    public long getStateTtlSeconds() {
        return stateTtlSeconds;
    }

    public void setStateTtlSeconds(long stateTtlSeconds) {
        this.stateTtlSeconds = stateTtlSeconds;
    }

    public Google getGoogle() {
        return google;
    }

    public void setGoogle(Google google) {
        this.google = google != null ? google : new Google();
    }

    public GitHub getGithub() {
        return github;
    }

    public void setGithub(GitHub github) {
        this.github = github != null ? github : new GitHub();
    }

    @Override
    public String toString() {
        return "OAuthProperties[allowLoopback=" + allowLoopback
                + ", connectTimeoutMs=" + connectTimeoutMs
                + ", requestTimeoutMs=" + requestTimeoutMs
                + ", stateTtlSeconds=" + stateTtlSeconds
                + ", google=" + google
                + ", github=" + github + "]";
    }

    public static class Google {

        private boolean enabled = false;
        private String clientId;
        private String clientSecret;
        private String redirectUri;
        private String authUrl = "https://accounts.google.com/o/oauth2/v2/auth";
        private String tokenUrl = "https://oauth2.googleapis.com/token";
        private String userinfoUrl = "https://openidconnect.googleapis.com/v1/userinfo";

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getClientId() {
            return clientId;
        }

        public void setClientId(String clientId) {
            this.clientId = clientId;
        }

        public String getClientSecret() {
            return clientSecret;
        }

        public void setClientSecret(String clientSecret) {
            this.clientSecret = clientSecret;
        }

        public String getRedirectUri() {
            return redirectUri;
        }

        public void setRedirectUri(String redirectUri) {
            this.redirectUri = redirectUri;
        }

        public String getAuthUrl() {
            return authUrl;
        }

        public void setAuthUrl(String authUrl) {
            this.authUrl = authUrl;
        }

        public String getTokenUrl() {
            return tokenUrl;
        }

        public void setTokenUrl(String tokenUrl) {
            this.tokenUrl = tokenUrl;
        }

        public String getUserinfoUrl() {
            return userinfoUrl;
        }

        public void setUserinfoUrl(String userinfoUrl) {
            this.userinfoUrl = userinfoUrl;
        }

        public boolean isConfigured() {
            return enabled
                    && hasText(clientId)
                    && hasText(clientSecret)
                    && hasText(redirectUri)
                    && hasText(authUrl)
                    && hasText(tokenUrl)
                    && hasText(userinfoUrl);
        }

        @Override
        public String toString() {
            return "Google[enabled=" + enabled
                    + ", clientIdConfigured=" + hasText(clientId)
                    + ", clientSecret=[REDACTED]"
                    + ", redirectUri=" + redirectUri
                    + ", authUrl=" + authUrl
                    + ", tokenUrl=" + tokenUrl
                    + ", userinfoUrl=" + userinfoUrl + "]";
        }
    }

    public static class GitHub {

        private boolean enabled = false;
        private String clientId;
        private String clientSecret;
        private String redirectUri;
        private String authUrl = "https://github.com/login/oauth/authorize";
        private String tokenUrl = "https://github.com/login/oauth/access_token";
        private String userUrl = "https://api.github.com/user";

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getClientId() {
            return clientId;
        }

        public void setClientId(String clientId) {
            this.clientId = clientId;
        }

        public String getClientSecret() {
            return clientSecret;
        }

        public void setClientSecret(String clientSecret) {
            this.clientSecret = clientSecret;
        }

        public String getRedirectUri() {
            return redirectUri;
        }

        public void setRedirectUri(String redirectUri) {
            this.redirectUri = redirectUri;
        }

        public String getAuthUrl() {
            return authUrl;
        }

        public void setAuthUrl(String authUrl) {
            this.authUrl = authUrl;
        }

        public String getTokenUrl() {
            return tokenUrl;
        }

        public void setTokenUrl(String tokenUrl) {
            this.tokenUrl = tokenUrl;
        }

        public String getUserUrl() {
            return userUrl;
        }

        public void setUserUrl(String userUrl) {
            this.userUrl = userUrl;
        }

        public boolean isConfigured() {
            return enabled
                    && hasText(clientId)
                    && hasText(clientSecret)
                    && hasText(redirectUri)
                    && hasText(authUrl)
                    && hasText(tokenUrl)
                    && hasText(userUrl);
        }

        @Override
        public String toString() {
            return "GitHub[enabled=" + enabled
                    + ", clientIdConfigured=" + hasText(clientId)
                    + ", clientSecret=[REDACTED]"
                    + ", redirectUri=" + redirectUri
                    + ", authUrl=" + authUrl
                    + ", tokenUrl=" + tokenUrl
                    + ", userUrl=" + userUrl + "]";
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
