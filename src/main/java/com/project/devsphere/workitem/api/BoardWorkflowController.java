package com.project.devsphere.workitem.api;

import com.project.devsphere.identity.application.SessionService.Principal;
import com.project.devsphere.workitem.application.BoardWorkflow;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1")
public class BoardWorkflowController {
    private static final String BOARD = "/workspaces/{workspaceId}/projects/{projectId}/board-workflow";
    private static final String GRANTS = "/admin/ai/board-grants";
    public record Change(@NotNull Boolean doneLocked, @NotNull Boolean automatic, @NotNull Long version) {}
    public record Permission(@NotNull Boolean granted, @NotNull Long version) {}
    private final BoardWorkflow rules;

    public BoardWorkflowController(BoardWorkflow rules) { this.rules = rules; }

    @GetMapping(BOARD)
    public BoardWorkflow.Settings read(@AuthenticationPrincipal Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId) {
        return rules.read(actor,workspaceId,projectId);
    }

    @PutMapping(BOARD)
    public BoardWorkflow.Settings save(@AuthenticationPrincipal Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @Valid @RequestBody Change change) {
        return rules.save(actor,workspaceId,projectId,change.doneLocked(),change.automatic(),change.version());
    }

    @GetMapping(GRANTS)
    public List<BoardWorkflow.Grant> list(@AuthenticationPrincipal Principal actor) { return rules.grants(actor); }

    @PutMapping(GRANTS+"/{projectId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void grant(@AuthenticationPrincipal Principal actor, @PathVariable UUID projectId,
                      @Valid @RequestBody Permission permission) {
        rules.grant(actor,projectId,permission.granted(),permission.version());
    }

    @ExceptionHandler(WorkspaceProjectException.class)
    ProblemDetail problem(WorkspaceProjectException ex) {
        var detail = ProblemDetail.forStatusAndDetail(ex.getStatus(),ex.getMessage());
        detail.setProperty("code",ex.getCode());
        return detail;
    }

    @ExceptionHandler(AccessDeniedException.class)
    @ResponseStatus(HttpStatus.FORBIDDEN)
    void denied() {}
}
