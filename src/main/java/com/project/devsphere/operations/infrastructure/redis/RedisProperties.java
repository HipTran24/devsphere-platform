package com.project.devsphere.operations.infrastructure.redis;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Redis connection and circuit-breaker configuration ({@code devsphere.redis.*}).
 *
 * <p>Credentials are redacted from {@link #toString()} so secrets are never written to logs or
 * diagnostics.</p>
 */
@ConfigurationProperties(prefix = "devsphere.redis")
public class RedisProperties {

    private boolean enabled = false;
    private String host = "localhost";
    private int port = 6379;
    private String username = "";
    private String password = "";
    private boolean tlsEnabled = false;
    private int connectTimeoutMs = 2000;
    private int readTimeoutMs = 2000;
    private String keyPrefix = "devsphere:";
    private long circuitBreakerCooldownMs = 10000L;
    private int maxPoolSize = 8;

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public String getHost() {
        return host;
    }

    public void setHost(String host) {
        this.host = host;
    }

    public int getPort() {
        return port;
    }

    public void setPort(int port) {
        this.port = port;
    }

    public String getUsername() {
        return username;
    }

    public void setUsername(String username) {
        this.username = username;
    }

    public String getPassword() {
        return password;
    }

    public void setPassword(String password) {
        this.password = password;
    }

    public boolean isTlsEnabled() {
        return tlsEnabled;
    }

    public void setTlsEnabled(boolean tlsEnabled) {
        this.tlsEnabled = tlsEnabled;
    }

    public int getConnectTimeoutMs() {
        return connectTimeoutMs;
    }

    public void setConnectTimeoutMs(int connectTimeoutMs) {
        this.connectTimeoutMs = connectTimeoutMs;
    }

    public int getReadTimeoutMs() {
        return readTimeoutMs;
    }

    public void setReadTimeoutMs(int readTimeoutMs) {
        this.readTimeoutMs = readTimeoutMs;
    }

    public String getKeyPrefix() {
        return keyPrefix;
    }

    public void setKeyPrefix(String keyPrefix) {
        this.keyPrefix = keyPrefix;
    }

    public long getCircuitBreakerCooldownMs() {
        return circuitBreakerCooldownMs;
    }

    public void setCircuitBreakerCooldownMs(long circuitBreakerCooldownMs) {
        this.circuitBreakerCooldownMs = circuitBreakerCooldownMs;
    }

    public int getMaxPoolSize() {
        return maxPoolSize;
    }

    public void setMaxPoolSize(int maxPoolSize) {
        this.maxPoolSize = maxPoolSize;
    }

    @Override
    public String toString() {
        return "RedisProperties[enabled=" + enabled
                + ", host=" + host
                + ", port=" + port
                + ", usernameConfigured=" + (username != null && !username.isBlank())
                + ", passwordConfigured=" + (password != null && !password.isBlank())
                + ", tlsEnabled=" + tlsEnabled
                + ", connectTimeoutMs=" + connectTimeoutMs
                + ", readTimeoutMs=" + readTimeoutMs
                + ", keyPrefix=" + keyPrefix
                + ", circuitBreakerCooldownMs=" + circuitBreakerCooldownMs
                + ", maxPoolSize=" + maxPoolSize + "]";
    }
}
