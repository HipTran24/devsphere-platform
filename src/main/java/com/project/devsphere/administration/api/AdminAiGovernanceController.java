package com.project.devsphere.administration.api;

import com.project.devsphere.administration.api.dto.AdminAiUsageLogResponse;
import com.project.devsphere.administration.api.dto.AdminAiUsageResponse;
import com.project.devsphere.administration.api.dto.AdminPageResponse;
import com.project.devsphere.administration.api.dto.AdminWorkspaceAiUsageResponse;
import com.project.devsphere.administration.application.AdminAiGovernanceService;
import com.project.devsphere.administration.application.AdminException;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;

/**
 * System-administrator console for AI usage telemetry and workspace privacy governance.
 */
@RestController
@RequestMapping("/api/v1/admin/ai")
public class AdminAiGovernanceController {

    private final AdminAiGovernanceService adminAiGovernanceService;
    private final AccessPolicy accessPolicy;

    public AdminAiGovernanceController(AdminAiGovernanceService adminAiGovernanceService, AccessPolicy accessPolicy) {
        this.adminAiGovernanceService = adminAiGovernanceService;
        this.accessPolicy = accessPolicy;
    }

    @GetMapping("/usage")
    public ResponseEntity<AdminAiUsageResponse> getUsage(
            @AuthenticationPrincipal SessionService.Principal principal,
            @RequestParam(required = false) UUID workspaceId,
            @RequestParam(required = false) UUID projectId,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to) {

        accessPolicy.requireSystemAdmin(principal);
        Instant fromInstant = parseInstant(from, "from");
        Instant toInstant = parseInstant(to, "to");

        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminAiGovernanceService.getUsage(workspaceId, projectId, fromInstant, toInstant));
    }

    @GetMapping("/usage/workspaces")
    public ResponseEntity<List<AdminWorkspaceAiUsageResponse>> getWorkspaceUsage(
            @AuthenticationPrincipal SessionService.Principal principal,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to) {

        accessPolicy.requireSystemAdmin(principal);
        Instant fromInstant = parseInstant(from, "from");
        Instant toInstant = parseInstant(to, "to");

        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminAiGovernanceService.getWorkspaceUsage(fromInstant, toInstant));
    }

    @GetMapping("/usage/logs")
    public ResponseEntity<AdminPageResponse<AdminAiUsageLogResponse>> getUsageLogs(
            @AuthenticationPrincipal SessionService.Principal principal,
            @RequestParam(required = false) UUID workspaceId,
            @RequestParam(required = false) String sourceType,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "25") int size) {

        accessPolicy.requireSystemAdmin(principal);
        Instant fromInstant = parseInstant(from, "from");
        Instant toInstant = parseInstant(to, "to");

        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminAiGovernanceService.getUsageLogs(workspaceId, sourceType, fromInstant, toInstant, page, size));
    }

    private static Instant parseInstant(String value, String paramName) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(value.trim());
        } catch (DateTimeParseException ex) {
            throw AdminException.validationFailed("Invalid ISO-8601 timestamp for parameter '" + paramName + "'");
        }
    }

    @ExceptionHandler(AdminException.class)
    public ResponseEntity<ProblemDetail> handleAdminException(AdminException ex) {
        return problem(ex.getStatus(), ex.getCode(), ex.getMessage());
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        return problem(HttpStatus.FORBIDDEN, "FORBIDDEN", "Access denied");
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ProblemDetail> handleValidation(MethodArgumentTypeMismatchException ex) {
        return problem(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Validation failed");
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(code);
        problem.setProperty("code", code);
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(problem);
    }
}
