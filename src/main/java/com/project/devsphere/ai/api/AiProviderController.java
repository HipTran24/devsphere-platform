package com.project.devsphere.ai.api;

import com.project.devsphere.ai.api.dto.AiConnectionInput;
import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.AiProviderPolicy;
import com.project.devsphere.ai.application.AiProviderSettings;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
public class AiProviderController {
    private static final String USER = "/api/v1/users/me/ai/provider";
    private static final String ADMIN = "/api/v1/admin/ai/providers";
    private final AiProviderSettings settings;
    private final AiProviderPolicy policy;
    private final AccessPolicy access;

    public AiProviderController(AiProviderSettings settings, AiProviderPolicy policy, AccessPolicy access) {
        this.settings = settings;
        this.policy = policy;
        this.access = access;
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
            org.springframework.http.converter.HttpMessageNotReadableException.class})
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
