package com.project.devsphere.ai.api;

import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.ProjectRoadmapService;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.planning.api.dto.PlanProposalResponse;
import com.project.devsphere.planning.application.PlanProposalException;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/ai/roadmaps")
public class ProjectRoadmapController {
    public record Generate(@Pattern(regexp = "en|vi") String locale, @Size(max = 12_000) String referenceNotes) {}
    public record ImportPlan(@Pattern(regexp = "en|vi") String locale,
                             @NotBlank @Size(max = ProjectRoadmapService.MAX_PLAN_CHARS) String plan) {}
    public record Prepare(@NotNull @Min(0) Integer phase) {}
    private final ProjectRoadmapService roadmaps;

    public ProjectRoadmapController(ProjectRoadmapService roadmaps) {
        this.roadmaps = roadmaps;
    }

    @GetMapping
    public ResponseEntity<List<ProjectRoadmapService.Roadmap>> list(
            @AuthenticationPrincipal SessionService.Principal principal, @PathVariable UUID workspaceId, @PathVariable UUID projectId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(roadmaps.list(principal, workspaceId, projectId));
    }

    @PostMapping
    public ResponseEntity<ProjectRoadmapService.Roadmap> generate(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @Valid @RequestBody Generate request) {
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(roadmaps.generate(principal, workspaceId, projectId, request.locale(), request.referenceNotes()));
    }

    @PostMapping("/import")
    public ResponseEntity<PlanProposalResponse> importPlan(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @Valid @RequestBody ImportPlan request) {
        var roadmap = roadmaps.importPlan(principal, workspaceId, projectId, request.locale(), request.plan());
        var proposal = roadmaps.queueImportedPlan(principal, workspaceId, projectId, roadmap.id());
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(proposal);
    }

    @GetMapping("/import/{proposalId}/schedule")
    public ResponseEntity<Map<String, String>> importScheduleStatus(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @PathVariable UUID proposalId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(roadmaps.importScheduleStatus(principal, workspaceId, projectId, proposalId));
    }

    @ExceptionHandler(PlanProposalException.class)
    public ResponseEntity<ProblemDetail> proposalError(PlanProposalException e) {
        var detail = ProblemDetail.forStatusAndDetail(e.getStatus(), e.getMessage());
        detail.setProperty("code", e.getCode());
        return ResponseEntity.status(e.getStatus()).cacheControl(CacheControl.noStore()).body(detail);
    }

    @PostMapping("/{roadmapId}/proposal")
    public ResponseEntity<PlanProposalResponse> prepare(@AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @PathVariable UUID roadmapId,
            @Valid @RequestBody Prepare request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(roadmaps.prepare(principal, workspaceId, projectId, roadmapId, request.phase()));
    }

    @ExceptionHandler(AiException.class)
    public ResponseEntity<ProblemDetail> error(AiException e) {
        var detail = ProblemDetail.forStatusAndDetail(e.getStatus(), e.getMessage());
        detail.setProperty("code", e.getCode());
        return ResponseEntity.status(e.getStatus()).cacheControl(CacheControl.noStore()).body(detail);
    }
}
