package com.project.devsphere.project.api;

import com.project.devsphere.identity.application.SessionService.Principal;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.project.application.ProjectInvitationService;
import com.project.devsphere.project.application.ProjectInvitationService.Invitation;
import com.project.devsphere.project.application.ProjectInvitationService.ReceivedInvitation;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1")
public class ProjectInvitationController {
    private static final String PROJECT = "/workspaces/{workspaceId}/projects/{projectId}/invitations";
    private static final String RECIPIENT = "/project-invitations/{id}";

    private final ProjectInvitationService invitations;

    public ProjectInvitationController(ProjectInvitationService invitations) {
        this.invitations = invitations;
    }

    public record Create(@NotBlank @Email @Size(max = 254) String email, @NotNull ProjectRole role, @Size(max = 80) String position) {}
    public record Accept(@Size(max = 80) String position) {}

    @GetMapping(PROJECT)
    public ResponseEntity<List<Invitation>> list(@AuthenticationPrincipal Principal caller, @PathVariable UUID workspaceId,
                                                  @PathVariable UUID projectId) {
        return response(HttpStatus.OK, invitations.list(caller, workspaceId, projectId));
    }

    @PostMapping(PROJECT)
    public ResponseEntity<Invitation> create(@AuthenticationPrincipal Principal caller, @PathVariable UUID workspaceId,
                                             @PathVariable UUID projectId, @Valid @RequestBody Create request) {
        return response(HttpStatus.CREATED, invitations.create(caller, workspaceId, projectId, request.email(), request.role(), request.position()));
    }

    @DeleteMapping(PROJECT + "/{id}")
    public ResponseEntity<Invitation> revoke(@AuthenticationPrincipal Principal caller, @PathVariable UUID workspaceId,
                                             @PathVariable UUID projectId, @PathVariable UUID id) {
        return response(HttpStatus.OK, invitations.revoke(caller, workspaceId, projectId, id));
    }

    @PostMapping(PROJECT + "/{id}/resend")
    public ResponseEntity<Invitation> resend(@AuthenticationPrincipal Principal caller, @PathVariable UUID workspaceId,
                                             @PathVariable UUID projectId, @PathVariable UUID id) {
        return response(HttpStatus.ACCEPTED, invitations.resend(caller, workspaceId, projectId, id));
    }

    @GetMapping("/project-invitations/received")
    public ResponseEntity<List<ReceivedInvitation>> listReceived(@AuthenticationPrincipal Principal caller) {
        return response(HttpStatus.OK, invitations.listReceived(caller));
    }

    @GetMapping(RECIPIENT)
    public ResponseEntity<Invitation> view(@AuthenticationPrincipal Principal caller, @PathVariable UUID id) {
        return response(HttpStatus.OK, invitations.view(caller, id));
    }

    @PostMapping(RECIPIENT + "/accept")
    public ResponseEntity<Invitation> accept(@AuthenticationPrincipal Principal caller,
                                             @PathVariable UUID id,
                                             @Valid @RequestBody(required = false) Accept request) {
        return response(HttpStatus.OK, invitations.respond(caller, id, true, request == null ? null : request.position()));
    }

    @PostMapping(RECIPIENT + "/decline")
    public ResponseEntity<Invitation> decline(@AuthenticationPrincipal Principal caller, @PathVariable UUID id) {
        return response(HttpStatus.OK, invitations.respond(caller, id, false));
    }

    @ExceptionHandler(WorkspaceProjectException.class)
    ResponseEntity<ProblemDetail> domainError(WorkspaceProjectException ex) {
        return response(ex.getStatus(), problem(ex.getStatus(), ex.getCode(), ex.getMessage()));
    }

    @ExceptionHandler(AccessDeniedException.class)
    ResponseEntity<ProblemDetail> forbidden() {
        return response(HttpStatus.FORBIDDEN, problem(HttpStatus.FORBIDDEN, "ACCESS_DENIED", "Access denied."));
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class})
    ResponseEntity<ProblemDetail> invalid() {
        return response(HttpStatus.BAD_REQUEST, problem(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Invalid invitation request."));
    }

    @ExceptionHandler(ProjectInvitationService.ResendLimited.class)
    ResponseEntity<ProblemDetail> rateLimited(ProjectInvitationService.ResendLimited ex) {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).cacheControl(CacheControl.noStore())
                .header(HttpHeaders.RETRY_AFTER, Long.toString(ex.retryAfter()))
                .body(problem(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", ex.getMessage()));
    }

    private static ProblemDetail problem(HttpStatus status, String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setProperty("code", code);
        return problem;
    }

    private static <T> ResponseEntity<T> response(HttpStatus status, T body) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(body);
    }
}
