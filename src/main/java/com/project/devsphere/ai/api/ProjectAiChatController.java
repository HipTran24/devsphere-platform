package com.project.devsphere.ai.api;

import com.project.devsphere.ai.application.AiException;
import com.project.devsphere.ai.application.RepositoryScanService;
import com.project.devsphere.ai.application.ProjectAiChatService;
import com.project.devsphere.ai.application.ProjectAiChatService.AiChatMessageDto;
import com.project.devsphere.ai.application.ProjectAiChatService.AiChatTurnResponse;
import com.project.devsphere.identity.application.SessionService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

@RestController
@RequestMapping(
        path = "/api/v1/workspaces/{workspaceId}/projects/{projectId}/ai",
        produces = MediaType.APPLICATION_JSON_VALUE
)
public class ProjectAiChatController {

    public record AskAiChatRequest(
            @NotBlank @Size(max = 4000) String body,
            @Pattern(regexp = "en|vi") String locale,
            Boolean useRepositorySource,
            @Size(min = 1, max = 500) String branch,
            Boolean compareBranches,
            ProjectAiChatService.ExpansionMode expansionMode
    ) {}

    private final ProjectAiChatService chatService;
    private final RepositoryScanService scans;

    public ProjectAiChatController(ProjectAiChatService chatService, RepositoryScanService scans) {
        this.scans = scans;
        this.chatService = Objects.requireNonNull(chatService, "chatService must not be null");
    }

    @GetMapping("/chat/messages")
    public ResponseEntity<List<AiChatMessageDto>> listMessages(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(chatService.listMessages(principal, workspaceId, projectId));
    }

    @PostMapping(path = "/chat/messages", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AiChatTurnResponse> sendMessage(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId,
            @Valid @RequestBody AskAiChatRequest request) {
        AiChatTurnResponse response = chatService.ask(principal, workspaceId, projectId, request.body(), request.locale(),
                Boolean.TRUE.equals(request.useRepositorySource()), request.branch(),
                Boolean.TRUE.equals(request.compareBranches()), request.expansionMode());
        HttpStatus status = response.permissionPrompt() != null ? HttpStatus.OK : HttpStatus.CREATED;
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .body(response);
    }

    @DeleteMapping("/chat/messages")
    public ResponseEntity<Void> clearMessages(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId) {
        chatService.clearMessages(principal, workspaceId, projectId);
        return ResponseEntity.noContent()
                .cacheControl(CacheControl.noStore())
                .build();
    }

    @DeleteMapping("/chat/messages/{jobId}")
    public ResponseEntity<Void> deleteMessageTurn(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID workspaceId,
            @PathVariable UUID projectId,
            @PathVariable UUID jobId) {
        chatService.deleteMessageTurn(principal, workspaceId, projectId, jobId);
        return ResponseEntity.noContent()
                .cacheControl(CacheControl.noStore())
                .build();
    }

    @GetMapping("/repository-index")
    public ResponseEntity<RepositoryScanService.Status> index(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(scans.status(actor,workspaceId,projectId));
    }

    @GetMapping("/repository-index/{sha}")
    public ResponseEntity<RepositoryScanService.Details> graph(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @PathVariable String sha,
            @RequestParam(defaultValue = "") String filter) {
        if (filter.length() > 200) throw AiException.invalidInput("Search text is too long.");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(scans.details(actor,workspaceId,projectId,sha,filter));
    }

    public record ScanRequest(boolean automatic) {}

    @PostMapping(path = "/repository-index", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> startIndex(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId, @RequestBody ScanRequest request) {
        scans.start(actor,workspaceId,projectId,request.automatic());
        return ResponseEntity.accepted().build();
    }

    @DeleteMapping("/repository-index")
    public ResponseEntity<Void> removeIndex(@AuthenticationPrincipal SessionService.Principal actor,
            @PathVariable UUID workspaceId, @PathVariable UUID projectId) {
        scans.remove(actor,workspaceId,projectId);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler(AiException.class)
    public ResponseEntity<ProblemDetail> handleAiException(AiException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setTitle(ex.getStatus().getReasonPhrase());
        problem.setProperty("code", ex.getCode());
        return ResponseEntity.status(ex.getStatus()).cacheControl(CacheControl.noStore()).body(problem);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, ex.getMessage());
        problem.setTitle("Forbidden");
        problem.setProperty("code", "ACCESS_DENIED");
        return ResponseEntity.status(HttpStatus.FORBIDDEN).cacheControl(CacheControl.noStore()).body(problem);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ProblemDetail> handleValidation(MethodArgumentNotValidException ex) {
        String message = ex.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(err -> err.getField() + ": " + err.getDefaultMessage())
                .orElse("Validation failed");
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, message);
        problem.setTitle("Bad Request");
        problem.setProperty("code", "VALIDATION_FAILED");
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore()).body(problem);
    }
}
