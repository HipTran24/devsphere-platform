package com.project.devsphere.planning.api;

import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.planning.api.dto.ProjectScheduleHistoryResponse;
import com.project.devsphere.planning.api.dto.ProjectScheduleResponse;
import com.project.devsphere.planning.application.ProjectScheduleService;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
public class ProjectScheduleController {

    private final ProjectScheduleService service;

    public ProjectScheduleController(ProjectScheduleService service) {
        this.service = service;
    }

    @GetMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/schedule")
    public ResponseEntity<ProjectScheduleResponse> getActiveSchedule(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.getActiveSchedule(principal, workspaceId, projectId));
    }

    @GetMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/schedule/versions")
    public ResponseEntity<ProjectScheduleHistoryResponse> getScheduleHistory(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.getScheduleHistory(principal, workspaceId, projectId));
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> accessDenied() {
        return problem(HttpStatus.FORBIDDEN, "ACCESS_DENIED", "Access denied");
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ProblemDetail> invalidScope() {
        return problem(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Invalid workspace or project identifier");
    }

    private ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String detail) {
        ProblemDetail error = ProblemDetail.forStatusAndDetail(status, detail);
        error.setTitle(code);
        error.setProperty("code", code);
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .body(error);
    }
}
