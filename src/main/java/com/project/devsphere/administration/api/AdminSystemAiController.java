package com.project.devsphere.administration.api;

import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.SystemAiService;
import com.project.devsphere.ai.application.SystemAiService.*;
import com.project.devsphere.identity.application.SessionService.Principal;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.UUID;

/**
 * System-admin controller for managing platform System AI providers (official, custom, self-hosted LLMs)
 * and System AI daily / 30-day user quotas.
 */
@RestController
@RequestMapping("/api/v1/admin/ai/system")
public class AdminSystemAiController {

    public record ResetQuotaRequest(Long bonusTokens) {}

    private final SystemAiService systemAiService;

    public AdminSystemAiController(SystemAiService systemAiService) {
        this.systemAiService = systemAiService;
    }

    @GetMapping
    public ResponseEntity<AdminSystemAiView> get(@AuthenticationPrincipal Principal admin) {
        return ok(systemAiService.adminView(admin));
    }

    @PostMapping("/providers/test")
    public ResponseEntity<Void> test(
            @AuthenticationPrincipal Principal admin,
            @RequestParam(required = false) UUID providerId,
            @RequestBody SystemProviderRequest input) {
        systemAiService.testProvider(admin, input, providerId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/providers")
    public ResponseEntity<SystemProviderSummary> create(
            @AuthenticationPrincipal Principal admin,
            @RequestBody SystemProviderRequest input) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore())
                .body(systemAiService.createProvider(admin, input));
    }

    @PutMapping("/providers/{providerId}")
    public ResponseEntity<SystemProviderSummary> update(
            @AuthenticationPrincipal Principal admin,
            @PathVariable UUID providerId,
            @RequestBody SystemProviderRequest input) {
        return ok(systemAiService.updateProvider(admin, providerId, input));
    }

    @PostMapping("/providers/{providerId}/activate")
    public ResponseEntity<AdminSystemAiView> activate(
            @AuthenticationPrincipal Principal admin,
            @PathVariable UUID providerId) {
        return ok(systemAiService.activateProvider(admin, providerId));
    }

    @PostMapping("/providers/deactivate")
    public ResponseEntity<AdminSystemAiView> deactivate(@AuthenticationPrincipal Principal admin) {
        return ok(systemAiService.deactivateAll(admin));
    }

    @DeleteMapping("/providers/{providerId}")
    public ResponseEntity<Void> delete(
            @AuthenticationPrincipal Principal admin,
            @PathVariable UUID providerId) {
        systemAiService.deleteProvider(admin, providerId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping("/quota")
    public ResponseEntity<QuotaConfig> updateQuota(
            @AuthenticationPrincipal Principal admin,
            @RequestBody QuotaConfig config) {
        return ok(systemAiService.updateQuotaConfig(admin, config));
    }

    @GetMapping("/quotas")
    public ResponseEntity<AdminUserQuotaPage> listQuotas(
            @AuthenticationPrincipal Principal admin,
            @RequestParam(required = false) String q,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return ok(systemAiService.listUserQuotas(admin, q, page, size));
    }

    @PostMapping("/quotas/{userId}/reset")
    public ResponseEntity<UserQuotaStatus> resetQuota(
            @AuthenticationPrincipal Principal admin,
            @PathVariable UUID userId,
            @RequestBody(required = false) ResetQuotaRequest request) {
        return ok(systemAiService.resetUserQuota(admin, userId, request != null ? request.bonusTokens() : null));
    }

    private static <T> ResponseEntity<T> ok(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    @ExceptionHandler(AiException.class)
    public ResponseEntity<ProblemDetail> handleAi(AiException ex) {
        return problem(ex.getStatus(), ex.getCode(), ex.getMessage());
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleDenied(AccessDeniedException ex) {
        return problem(HttpStatus.FORBIDDEN, "FORBIDDEN", "Access denied");
    }

    @ExceptionHandler({MethodArgumentTypeMismatchException.class,
            org.springframework.http.converter.HttpMessageNotReadableException.class})
    public ResponseEntity<ProblemDetail> handleInvalid() {
        return problem(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "Check the System AI provider or quota fields.");
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(code);
        problem.setProperty("code", code);
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(problem);
    }
}
