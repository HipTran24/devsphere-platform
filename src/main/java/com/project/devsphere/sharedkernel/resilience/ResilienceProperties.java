package com.project.devsphere.sharedkernel.resilience;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration properties for outbound integration circuit breakers and concurrency bulkheads
 * ({@code devsphere.resilience.*}).
 */
@ConfigurationProperties(prefix = "devsphere.resilience")
public class ResilienceProperties {

    private Policy ai = new Policy(true, 5, 30000L, 16);
    private Policy github = new Policy(true, 5, 30000L, 16);

    public Policy getAi() {
        return ai;
    }

    public void setAi(Policy ai) {
        this.ai = ai != null ? ai : new Policy(true, 5, 30000L, 16);
    }

    public Policy getGithub() {
        return github;
    }

    public void setGithub(Policy github) {
        this.github = github != null ? github : new Policy(true, 5, 30000L, 16);
    }

    public static class Policy {

        private boolean enabled = true;
        private int failureThreshold = 5;
        private long openCooldownMs = 30000L;
        private int maxConcurrentCalls = 16;

        public Policy() {
        }

        public Policy(boolean enabled, int failureThreshold, long openCooldownMs, int maxConcurrentCalls) {
            this.enabled = enabled;
            this.failureThreshold = failureThreshold;
            this.openCooldownMs = openCooldownMs;
            this.maxConcurrentCalls = maxConcurrentCalls;
        }

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public int getFailureThreshold() {
            return failureThreshold;
        }

        public void setFailureThreshold(int failureThreshold) {
            this.failureThreshold = failureThreshold;
        }

        public long getOpenCooldownMs() {
            return openCooldownMs;
        }

        public void setOpenCooldownMs(long openCooldownMs) {
            this.openCooldownMs = openCooldownMs;
        }

        public int getMaxConcurrentCalls() {
            return maxConcurrentCalls;
        }

        public void setMaxConcurrentCalls(int maxConcurrentCalls) {
            this.maxConcurrentCalls = maxConcurrentCalls;
        }
    }
}
