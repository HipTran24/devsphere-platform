package com.project.devsphere.identity.api;

import com.project.devsphere.identity.application.OAuthException;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.application.UserProfileService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Self-service authenticated user profile, active session management, and OAuth unlinking endpoints.
 */
@RestController
@RequestMapping("/api/v1/users/me")
public class UserProfileController {

    private final UserProfileService userProfileService;

    public UserProfileController(UserProfileService userProfileService) {
        this.userProfileService = Objects.requireNonNull(userProfileService, "userProfileService must not be null");
    }

    public record UpdateUserProfileRequest(
            String displayName,
            String avatarKey,
            Boolean clearAvatar,
            @NotNull(message = "expectedVersion is required")
            @Min(value = 0, message = "expectedVersion must be non-negative")
            Long expectedVersion) {
    }

    @GetMapping
    public ResponseEntity<UserProfileService.UserProfileResponse> getProfile(
            @AuthenticationPrincipal SessionService.Principal principal) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(userProfileService.getMyProfile(principal));
    }

    @PatchMapping
    public ResponseEntity<UserProfileService.UserProfileResponse> updateProfile(
            @AuthenticationPrincipal SessionService.Principal principal,
            @Valid @RequestBody UpdateUserProfileRequest request) {
        UserProfileService.UpdateProfileCommand command = new UserProfileService.UpdateProfileCommand(
                request.displayName(),
                request.avatarKey(),
                request.clearAvatar(),
                request.expectedVersion()
        );
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(userProfileService.updateMyProfile(principal, command));
    }

    @GetMapping("/sessions")
    public ResponseEntity<List<SessionService.SessionSummary>> listSessions(
            @AuthenticationPrincipal SessionService.Principal principal) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(userProfileService.listMySessions(principal));
    }

    @DeleteMapping("/sessions/{familyId}")
    public ResponseEntity<?> revokeSession(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID familyId) {
        if (!userProfileService.revokeMySession(principal, familyId)) {
            ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Active session was not found.");
            problem.setTitle(HttpStatus.NOT_FOUND.getReasonPhrase());
            problem.setProperty("code", "SESSION_NOT_FOUND");
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .cacheControl(CacheControl.noStore())
                    .body(problem);
        }
        return ResponseEntity.noContent()
                .cacheControl(CacheControl.noStore())
                .build();
    }

    @DeleteMapping("/github")
    public ResponseEntity<Void> unlinkGitHub(
            @AuthenticationPrincipal SessionService.Principal principal) {
        userProfileService.unlinkGitHub(principal);
        return ResponseEntity.noContent()
                .cacheControl(CacheControl.noStore())
                .build();
    }

    @ExceptionHandler(OAuthException.class)
    public ResponseEntity<ProblemDetail> handleOAuthException(OAuthException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setTitle(ex.getStatus().getReasonPhrase());
        problem.setProperty("code", ex.getCode());
        return ResponseEntity.status(ex.getStatus())
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, ex.getMessage());
        problem.setTitle(HttpStatus.FORBIDDEN.getReasonPhrase());
        problem.setProperty("code", "ACCESS_DENIED");
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler({
            MethodArgumentNotValidException.class,
            HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class
    })
    public ResponseEntity<ProblemDetail> handleValidationExceptions() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Invalid request.");
        problem.setTitle(HttpStatus.BAD_REQUEST.getReasonPhrase());
        problem.setProperty("code", "VALIDATION_FAILED");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }
}
