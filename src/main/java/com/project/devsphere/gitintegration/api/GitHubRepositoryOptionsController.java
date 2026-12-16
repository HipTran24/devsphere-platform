package com.project.devsphere.gitintegration.api;

import com.project.devsphere.gitintegration.infrastructure.GitHubRepositoryGrant;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class GitHubRepositoryOptionsController {
    private final AccessPolicy accessPolicy;
    private final GitHubRepositoryGrant grant;

    public GitHubRepositoryOptionsController(AccessPolicy accessPolicy, GitHubRepositoryGrant grant) {
        this.accessPolicy = accessPolicy;
        this.grant = grant;
    }

    @GetMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/github/repository-options")
    public ResponseEntity<Options> options(@AuthenticationPrincipal SessionService.Principal principal,
                                          @PathVariable UUID workspaceId, @PathVariable UUID projectId) {
        accessPolicy.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Options(grant.required(),
                grant.options(projectId).stream().map(option -> new RepositoryOption(Long.toString(option.installationId()),
                        Long.toString(option.repositoryId()), option.fullName())).toList()));
    }

    public record Options(boolean required, List<RepositoryOption> repositories) {}
    public record RepositoryOption(String installationId, String repositoryId, String fullName) {}
}
