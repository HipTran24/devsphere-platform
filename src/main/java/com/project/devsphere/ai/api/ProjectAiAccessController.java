package com.project.devsphere.ai.api;

import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.ProjectAiAccess;
import com.project.devsphere.ai.application.ProjectAiPreferences;
import com.project.devsphere.identity.application.SessionService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/ai/access")
public class ProjectAiAccessController {
    public record Request(@NotNull ProjectAiAccess.Capability capability, @NotBlank @Size(max = 500) String reason) {}
    public record Resolution(@NotNull ProjectAiAccess.Decision decision, OffsetDateTime expiresAt) {}
    public record Preference(@NotNull ProjectAiPreferences.Mode mode) {}
    public record AccessLevelInput(@NotNull ProjectAiPreferences.AccessLevel accessLevel) {}
    public record ChatAutoExpandInput(boolean enabled) {}

    private final ProjectAiAccess aiAccess;
    private final ProjectAiPreferences preferences;

    public ProjectAiAccessController(ProjectAiAccess aiAccess, ProjectAiPreferences preferences) {
        this.preferences = preferences;
        this.aiAccess = aiAccess;
    }

    @PutMapping("/policy")
    public ResponseEntity<Void> changePolicy(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @Valid @RequestBody Preference input) {
        preferences.change(actor, workspaceId, projectId, input.mode());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping("/level")
    public ResponseEntity<ProjectAiAccess.AccessView> changeLevel(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @Valid @RequestBody AccessLevelInput input) {
        preferences.changeAccessLevel(actor, workspaceId, projectId, input.accessLevel());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(aiAccess.list(actor, workspaceId, projectId));
    }

    @PutMapping("/chat-auto-expand")
    public ResponseEntity<ProjectAiAccess.AccessView> changeChatAutoExpand(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @RequestBody ChatAutoExpandInput input) {
        preferences.changeChatAutoExpand(actor, workspaceId, projectId, input.enabled());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(aiAccess.list(actor, workspaceId, projectId));
    }

    @GetMapping
    public ResponseEntity<ProjectAiAccess.AccessView> list(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(aiAccess.list(principal, workspaceId, projectId));
    }

    @PostMapping
    public ResponseEntity<Map<String, UUID>> request(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @Valid @RequestBody Request body) {
        UUID id = aiAccess.request(principal, workspaceId, projectId, body.capability(), body.reason());
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(Map.of("id", id));
    }

    @PostMapping("/{requestId}/decision")
    public ResponseEntity<Void> decide(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @PathVariable UUID requestId,
            @Valid @RequestBody Resolution body) {
        aiAccess.decide(principal, workspaceId, projectId, requestId, body.decision(), body.expiresAt());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(AiException.class)
    public ResponseEntity<ProblemDetail> error(AiException e) {
        var problem = ProblemDetail.forStatusAndDetail(e.getStatus(), e.getMessage());
        problem.setProperty("code", e.getCode());
        return ResponseEntity.status(e.getStatus()).cacheControl(CacheControl.noStore()).body(problem);
    }
}
