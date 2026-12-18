package com.project.devsphere.ai.api;

import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.AiPlanImportService;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/ai/jobs")
public class AiPlanImportController {
    private final AiPlanImportService plans;

    public AiPlanImportController(AiPlanImportService plans) {
        this.plans = plans;
    }

    @PostMapping("/{jobId}/backlog")
    public Map<String, Object> importPlan(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId,
            @PathVariable UUID jobId,
            @Valid @RequestBody AiPlanImportService.Selection selection) {
        return plans.importPlan(principal, workspaceId, projectId, jobId, selection);
    }

    @ExceptionHandler(AccessDeniedException.class)
    ProblemDetail denied(AccessDeniedException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, ex.getMessage());
        problem.setProperty("code", "ACCESS_DENIED");
        return problem;
    }

    @ExceptionHandler(AiException.class)
    ProblemDetail aiError(AiException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setProperty("code", ex.getCode());
        return problem;
    }

    @ExceptionHandler(WorkspaceProjectException.class)
    ProblemDetail workItemError(WorkspaceProjectException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setProperty("code", ex.getCode());
        return problem;
    }
}
