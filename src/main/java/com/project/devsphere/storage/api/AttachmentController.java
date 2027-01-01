package com.project.devsphere.storage.api;

import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.storage.api.dto.*;
import com.project.devsphere.storage.application.AttachmentService;
import com.project.devsphere.storage.application.StorageException;
import com.project.devsphere.storage.domain.Attachment;
import jakarta.validation.Valid;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.support.MissingServletRequestPartException;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/projects/{projectId}/attachments")
public class AttachmentController {

    private final AttachmentService attachmentService;

    public AttachmentController(AttachmentService attachmentService) {
        this.attachmentService = Objects.requireNonNull(attachmentService, "attachmentService must not be null");
    }

    @GetMapping("/chat-messages/{messageId}")
    public ResponseEntity<List<ChatAttachmentMetadata>> listChatAttachments(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable("workspaceId") UUID workspaceId,
            @PathVariable("projectId") UUID projectId,
            @PathVariable("messageId") UUID messageId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(attachmentService.listChatAttachments(principal, workspaceId, projectId, messageId));
    }

    @PostMapping(path = "/chat-messages/{messageId}/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ChatAttachmentMetadata> uploadChatAttachmentDirect(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable("workspaceId") UUID workspaceId,
            @PathVariable("projectId") UUID projectId,
            @PathVariable("messageId") UUID messageId,
            @RequestParam("file") MultipartFile file) {
        if (file == null) {
            throw StorageException.validationFailed("File is required.");
        }
        try {
            ChatAttachmentMetadata saved = attachmentService.uploadChatAttachmentDirect(
                    principal,
                    workspaceId,
                    projectId,
                    messageId,
                    file.getOriginalFilename(),
                    file.getContentType(),
                    file.getBytes()
            );
            return ResponseEntity.status(HttpStatus.CREATED)
                    .cacheControl(CacheControl.noStore())
                    .body(saved);
        } catch (IOException ex) {
            throw StorageException.validationFailed("Could not read uploaded file.");
        }
    }

    @GetMapping("/{attachmentId}/content")
    public ResponseEntity<byte[]> downloadAttachmentContent(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable("workspaceId") UUID workspaceId,
            @PathVariable("projectId") UUID projectId,
            @PathVariable("attachmentId") UUID attachmentId,
            @RequestParam(name = "inline", defaultValue = "false") boolean inline) {

        AttachmentService.AttachmentBinary binary = attachmentService.downloadAttachmentContent(
                principal, workspaceId, projectId, attachmentId);
        boolean serveInline = inline && binary.inlineSafe();
        ContentDisposition disposition = (serveInline ? ContentDisposition.inline() : ContentDisposition.attachment())
                .filename(binary.filename(), StandardCharsets.UTF_8)
                .build();
        MediaType mediaType;
        try {
            mediaType = serveInline ? MediaType.parseMediaType(binary.contentType()) : MediaType.APPLICATION_OCTET_STREAM;
        } catch (IllegalArgumentException ex) {
            mediaType = MediaType.APPLICATION_OCTET_STREAM;
        }
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .contentType(mediaType)
                .contentLength(binary.fileSize())
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .header("X-Content-Type-Options", "nosniff")
                .body(binary.data());
    }

    @PostMapping("/upload-request")
    public ResponseEntity<UploadRequestResponse> requestUpload(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable("workspaceId") UUID workspaceId,
            @PathVariable("projectId") UUID projectId,
            @Valid @RequestBody UploadRequestCommand request) {

        UploadRequestResponse response = attachmentService.requestUpload(
                principal,
                workspaceId,
                projectId,
                request
        );
        return ResponseEntity.status(HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore())
                .body(response);
    }

    @PostMapping("/{attachmentId}/confirm")
    public ResponseEntity<AttachmentResponse> confirmUpload(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable("workspaceId") UUID workspaceId,
            @PathVariable("projectId") UUID projectId,
            @PathVariable("attachmentId") UUID attachmentId,
            @RequestBody(required = false) ConfirmUploadRequest request) {

        Attachment.Visibility targetVisibility = request != null ? request.visibility() : null;
        Attachment attachment = attachmentService.confirmUpload(
                principal,
                workspaceId,
                projectId,
                attachmentId,
                targetVisibility
        );
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(AttachmentResponse.from(attachment));
    }

    @GetMapping("/{attachmentId}/download")
    public ResponseEntity<DownloadAttachmentResponse> requestDownload(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable("workspaceId") UUID workspaceId,
            @PathVariable("projectId") UUID projectId,
            @PathVariable("attachmentId") UUID attachmentId) {

        DownloadAttachmentResponse response = attachmentService.requestDownload(
                principal,
                workspaceId,
                projectId,
                attachmentId
        );
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(response);
    }

    @ExceptionHandler(StorageException.class)
    public ResponseEntity<ProblemDetail> handleStorageException(StorageException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setTitle(ex.getCode());
        problem.setProperty("code", ex.getCode());
        return ResponseEntity.status(ex.getStatus())
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ProblemDetail> handleAccessDenied(AccessDeniedException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, ex.getMessage());
        problem.setTitle("ACCESS_DENIED");
        problem.setProperty("code", "ACCESS_DENIED");
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler({
            MethodArgumentNotValidException.class,
            HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class,
            MissingServletRequestPartException.class
    })
    public ResponseEntity<ProblemDetail> handleValidationExceptions(Exception ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Validation failed: " + ex.getMessage());
        problem.setTitle("VALIDATION_FAILED");
        problem.setProperty("code", "VALIDATION_FAILED");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<ProblemDetail> handleMaxUploadSize() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.PAYLOAD_TOO_LARGE, "File size must not exceed 20MB.");
        problem.setTitle("INVALID_FILE_SIZE");
        problem.setProperty("code", "INVALID_FILE_SIZE");
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<ProblemDetail> handleDataIntegrityViolation(DataIntegrityViolationException ex) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Data integrity conflict: " + ex.getMessage());
        problem.setTitle("CONFLICT");
        problem.setProperty("code", "CONFLICT");
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .cacheControl(CacheControl.noStore())
                .body(problem);
    }
}
