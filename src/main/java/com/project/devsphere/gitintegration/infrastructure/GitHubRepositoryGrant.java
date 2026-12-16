package com.project.devsphere.gitintegration.infrastructure;

import com.project.devsphere.gitintegration.application.GitHubException;
import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

@Component
public class GitHubRepositoryGrant {
    private static final Set<String> LOOPBACK = Set.of("localhost", "127.0.0.1", "[::1]");
    private static final Pattern REPOSITORY = Pattern.compile("[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+");

    private final GitHubAppProperties properties;
    private final Environment environment;

    public GitHubRepositoryGrant(GitHubAppProperties properties, Environment environment) {
        this.properties = properties;
        this.environment = environment;
    }

    public boolean required() {
        if (environment.matchesProfiles("prod", "staging")) return true;
        if (!properties.isEnabled()) return false;
        try {
            String host = URI.create(properties.getApiBaseUrl()).getHost();
            return !GitHubRestClient.isEffectiveAllowLoopbackApi(properties, environment)
                    || host == null || !LOOPBACK.contains(host.toLowerCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            return true;
        }
    }

    public void require(UUID projectId, long installationId, long repositoryId, String fullName) {
        if (required() && !allows(projectId, installationId, repositoryId, fullName)) {
            throw GitHubException.accessDenied("This GitHub repository is not authorized for the project");
        }
    }

    public List<RepositoryOption> options(UUID projectId) {
        String prefix = projectId.toString() + "=";
        return Arrays.stream(properties.getRepositoryGrants().split(","))
                .map(String::strip)
                .filter(grant -> grant.regionMatches(true, 0, prefix, 0, prefix.length()))
                .map(grant -> parseOption(grant.substring(prefix.length())))
                .filter(java.util.Objects::nonNull)
                .distinct()
                .toList();
    }

    private boolean allows(UUID projectId, long installationId, long repositoryId, String fullName) {
        return options(projectId).stream().anyMatch(option -> option.installationId() == installationId
                && option.repositoryId() == repositoryId && option.fullName().equalsIgnoreCase(fullName.trim()));
    }

    private RepositoryOption parseOption(String entry) {
        String[] parts = entry.split(":", 3);
        if (parts.length != 3 || !REPOSITORY.matcher(parts[2]).matches()) return null;
        try {
            long installationId = Long.parseLong(parts[0]);
            long repositoryId = Long.parseLong(parts[1]);
            return installationId > 0 && repositoryId > 0 ? new RepositoryOption(installationId, repositoryId, parts[2]) : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    public record RepositoryOption(long installationId, long repositoryId, String fullName) {}
}
