package com.project.devsphere.administration.api;

import com.project.devsphere.administration.api.dto.AdminPageResponse;
import com.project.devsphere.administration.api.dto.AdminWebhookEventResponse;
import com.project.devsphere.administration.api.dto.AdminWebhookStatsResponse;
import com.project.devsphere.administration.application.AdminException;
import com.project.devsphere.administration.application.AdminWebhookService;
import com.project.devsphere.gitintegration.domain.GitHubEvent;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.operations.application.OperationsException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.UUID;

/**
 * System-administrator console for inspecting and retrying GitHub webhook deliveries.
 */
@RestController
@RequestMapping("/api/v1/admin/webhooks")
public class AdminWebhookController {

    private final AdminWebhookService adminWebhookService;
    private final AccessPolicy accessPolicy;

    public AdminWebhookController(AdminWebhookService adminWebhookService, AccessPolicy accessPolicy) {
        this.adminWebhookService = adminWebhookService;
        this.accessPolicy = accessPolicy;
    }

    @GetMapping
    public ResponseEntity<AdminPageResponse<AdminWebhookEventResponse>> listEvents(
            @AuthenticationPrincipal SessionService.Principal principal,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) GitHubEvent.ProcessStatus status,
            @RequestParam(required = false) String eventType,
            @RequestParam(required = false) UUID repositoryId,
            @RequestParam(required = false) UUID workspaceId,
            @RequestParam(required = false) UUID projectId,
            @RequestParam(required = false) String deliveryId,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to) {

        accessPolicy.requireSystemAdmin(principal);
        Instant fromInstant = parseInstant(from, "from");
        Instant toInstant = parseInstant(to, "to");

        AdminPageResponse<AdminWebhookEventResponse> response = adminWebhookService.listEvents(
                page, size, status, eventType, repositoryId, workspaceId, projectId, deliveryId, fromInstant, toInstant
        );
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(response);
    }

    @GetMapping("/stats")
    public ResponseEntity<AdminWebhookStatsResponse> getStats(
            @AuthenticationPrincipal SessionService.Principal principal) {

        accessPolicy.requireSystemAdmin(principal);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminWebhookService.getStats());
    }

    @PostMapping("/{eventId}/retry")
    public ResponseEntity<AdminWebhookEventResponse> retryEvent(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID eventId) {

        accessPolicy.requireSystemAdmin(principal);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminWebhookService.retryEvent(principal, eventId));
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

    @ExceptionHandler(OperationsException.class)
    public ResponseEntity<ProblemDetail> handleOperationsException(OperationsException ex) {
        return problem(ex.getStatus(), ex.getCode(), ex.getMessage());
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        return problem(HttpStatus.FORBIDDEN, "FORBIDDEN", "Access denied");
    }

    @ExceptionHandler({
            MethodArgumentNotValidException.class,
            HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class
    })
    public ResponseEntity<ProblemDetail> handleValidationExceptions(Exception ex) {
        return problem(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Validation failed");
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(code);
        problem.setProperty("code", code);
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(problem);
    }
}
