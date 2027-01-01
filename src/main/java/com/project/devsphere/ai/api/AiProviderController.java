package com.project.devsphere.ai.api;

import com.project.devsphere.ai.api.dto.AiConnectionInput;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.AiProviderPolicy;
import com.project.devsphere.ai.application.AiProviderSettings;
import com.project.devsphere.ai.application.UserAiUsageService;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
public class AiProviderController {
    private static final String USER = "/api/v1/users/me/ai/provider";
    private static final String USER_AI = "/api/v1/users/me/ai";
    private static final String ADMIN = "/api/v1/admin/ai/providers";

    public record ActiveSourceRequest(String source, UUID connectionId) {}

    private final AiProviderSettings settings;
    private final AiProviderPolicy policy;
    private final AccessPolicy access;
    private final UserAiUsageService userAiUsageService;

    public AiProviderController(
            AiProviderSettings settings,
            AiProviderPolicy policy,
            AccessPolicy access,
            UserAiUsageService userAiUsageService) {
        this.settings = settings;
        this.policy = policy;
        this.access = access;
        this.userAiUsageService = userAiUsageService;
    }

    @GetMapping(USER)
    public ResponseEntity<AiProviderSettings.View> get(@AuthenticationPrincipal Principal actor) {
        return response(settings.view(actor.userId()));
    }

    @PostMapping(USER + "/test")
    public ResponseEntity<Void> test(@AuthenticationPrincipal Principal actor, @Valid @RequestBody AiConnectionInput input) {
        settings.test(actor, input);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping(USER)
    public ResponseEntity<AiProviderSettings.View> save(@AuthenticationPrincipal Principal actor, @Valid @RequestBody AiConnectionInput input) {
        return response(settings.save(actor, input));
    }

    @DeleteMapping(USER)
    public ResponseEntity<Void> delete(@AuthenticationPrincipal Principal actor) {
        settings.delete(actor.userId());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping(USER_AI + "/connections/test")
    public ResponseEntity<Void> testConnection(
            @AuthenticationPrincipal Principal actor,
            @RequestParam(required = false) UUID connectionId,
            @Valid @RequestBody AiConnectionInput input) {
        settings.test(actor, input, connectionId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping(USER_AI + "/connections")
    public ResponseEntity<AiProviderSettings.View> createConnection(
            @AuthenticationPrincipal Principal actor,
            @RequestParam(defaultValue = "true") boolean activate,
            @Valid @RequestBody AiConnectionInput input) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore())
                .body(settings.createConnection(actor, input, activate));
    }

    @PutMapping(USER_AI + "/connections/{connectionId}")
    public ResponseEntity<AiProviderSettings.View> updateConnection(
            @AuthenticationPrincipal Principal actor,
            @PathVariable UUID connectionId,
            @Valid @RequestBody AiConnectionInput input) {
        return response(settings.updateConnection(actor, connectionId, input));
    }

    @DeleteMapping(USER_AI + "/connections/{connectionId}")
    public ResponseEntity<AiProviderSettings.View> deleteConnection(
            @AuthenticationPrincipal Principal actor,
            @PathVariable UUID connectionId) {
        return response(settings.deleteConnection(actor.userId(), connectionId));
    }

    @PutMapping(USER_AI + "/active")
    public ResponseEntity<AiProviderSettings.View> switchActive(
            @AuthenticationPrincipal Principal actor,
            @RequestBody ActiveSourceRequest request) {
        return response(settings.setActiveSource(
                actor,
                request != null ? request.source() : null,
                request != null ? request.connectionId() : null));
    }

    @GetMapping(USER_AI + "/usage")
    public ResponseEntity<UserAiUsageService.UserAiUsageResponse> usage(
            @AuthenticationPrincipal Principal actor,
            @RequestParam(defaultValue = "50") int limit) {
        return response(userAiUsageService.getUsage(actor.userId(), limit));
    }

    @GetMapping(ADMIN)
    public ResponseEntity<AiProviderPolicy.Policy> policy(@AuthenticationPrincipal Principal actor) {
        access.requireSystemAdmin(actor);
        return response(policy.current());
    }

    @PutMapping(ADMIN)
    public ResponseEntity<AiProviderPolicy.Policy> update(@AuthenticationPrincipal Principal actor,
            @RequestBody AiProviderPolicy.Policy changes) {
        return response(policy.update(actor, changes));
    }

    private static <T> ResponseEntity<T> response(T data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(data);
    }

    @ExceptionHandler({org.springframework.web.bind.MethodArgumentNotValidException.class,
            org.springframework.http.converter.HttpMessageNotReadableException.class,
            org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ProblemDetail> invalidInput() {
        return error(AiException.invalidInput("Check the connection or provider policy fields."));
    }

    @ExceptionHandler(AiException.class)
    public ResponseEntity<ProblemDetail> error(AiException e) {
        var problem = ProblemDetail.forStatusAndDetail(e.getStatus(), e.getMessage());
        problem.setProperty("code", e.getCode());
        return ResponseEntity.status(e.getStatus()).cacheControl(CacheControl.noStore()).body(problem);
    }
}
