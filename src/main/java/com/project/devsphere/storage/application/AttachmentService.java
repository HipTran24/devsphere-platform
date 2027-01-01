package com.project.devsphere.storage.application;

import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.ProjectScope;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.realtime.application.RealtimeEventPublisher;
import com.project.devsphere.storage.api.dto.ChatAttachmentMetadata;
import com.project.devsphere.storage.api.dto.DownloadAttachmentResponse;
import com.project.devsphere.storage.api.dto.RegisteredReportExport;
import com.project.devsphere.storage.api.dto.UploadRequestCommand;
import com.project.devsphere.storage.api.dto.UploadRequestResponse;
import com.project.devsphere.storage.domain.Attachment;
import com.project.devsphere.storage.infrastructure.S3StorageProperties;
import com.project.devsphere.storage.infrastructure.StorageKeyValidator;
import com.project.devsphere.storage.infrastructure.persistence.AttachmentRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;

@Service
public class AttachmentService {

    private static final Logger log = LoggerFactory.getLogger(AttachmentService.class);
    private static final long MAX_FILE_SIZE = 20971520L; // 20MB
    private static final Pattern SHA256_PATTERN = Pattern.compile("^[0-9a-f]{64}$");
    private static final Pattern SAFE_CONTENT_TYPE_PATTERN = Pattern.compile("^[a-z0-9][a-z0-9!#$&^_.+-]{0,58}/[a-z0-9][a-z0-9!#$&^_.+-]{0,58}$");
    private static final Set<String> INLINE_SAFE_IMAGE_TYPES = Set.of("image/png", "image/jpeg", "image/gif", "image/webp");
    private static final long PRESIGNED_EXPIRY_SECONDS = 300L; // 5 minutes, the storage adapters' maximum

    private static final Set<ProjectRole> CHAT_WRITERS = Set.of(
            ProjectRole.PM, ProjectRole.DEVELOPER, ProjectRole.PO, ProjectRole.QA, ProjectRole.BA, ProjectRole.SCRUM_MASTER);
    private static final Set<ProjectRole> FILE_UPLOADERS = Set.of(ProjectRole.PM, ProjectRole.DEVELOPER, ProjectRole.QA);
    private static final Set<ProjectRole> CHAT_READERS = ProjectRole.INTERNAL;

    private static final Set<String> ALLOWED_MIME_TYPES = Set.of(
            "image/png",
            "image/jpeg",
            "image/gif",
            "application/pdf",
            "text/plain",
            "application/json",
            "application/zip",
            "text/markdown",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    private final AttachmentRepository attachmentRepository;
    private final AccessPolicy accessPolicy;
    private final StorageProvider storageProvider;
    private final JdbcTemplate jdbcTemplate;
    private final StorageObjectClient storageObjectClient;
    private final AttachmentScanner scanner;
    private final S3StorageProperties s3StorageProperties;
    private final TransactionTemplate readTxTemplate;
    private final TransactionTemplate writeTxTemplate;
    private final RealtimeEventPublisher realtimeEventPublisher;

    public record AttachmentBinary(
            UUID attachmentId,
            String filename,
            String contentType,
            long fileSize,
            byte[] data,
            boolean inlineSafe) {
    }

    public AttachmentService(
            AttachmentRepository attachmentRepository,
            AccessPolicy accessPolicy,
            StorageProvider storageProvider,
            JdbcTemplate jdbcTemplate) {
        this(attachmentRepository, accessPolicy, storageProvider, jdbcTemplate,
                (StorageObjectClient) null, null, null, null, null);
    }

    public AttachmentService(
            AttachmentRepository attachmentRepository,
            AccessPolicy accessPolicy,
            StorageProvider storageProvider,
            JdbcTemplate jdbcTemplate,
            StorageObjectClient storageObjectClient,
            S3StorageProperties s3StorageProperties,
            TransactionTemplate transactionTemplate,
            AttachmentScanner scanner) {
        this(attachmentRepository, accessPolicy, storageProvider, jdbcTemplate,
                storageObjectClient, s3StorageProperties, transactionTemplate, scanner, null);
    }

    public AttachmentService(
            AttachmentRepository attachmentRepository,
            AccessPolicy accessPolicy,
            StorageProvider storageProvider,
            JdbcTemplate jdbcTemplate,
            StorageObjectClient storageObjectClient,
            S3StorageProperties s3StorageProperties,
            TransactionTemplate transactionTemplate,
            AttachmentScanner scanner,
            RealtimeEventPublisher realtimeEventPublisher) {
        this.scanner = scanner;
        this.realtimeEventPublisher = realtimeEventPublisher;
        this.attachmentRepository = Objects.requireNonNull(attachmentRepository, "attachmentRepository must not be null");
        this.accessPolicy = Objects.requireNonNull(accessPolicy, "accessPolicy must not be null");
        this.storageProvider = Objects.requireNonNull(storageProvider, "storageProvider must not be null");
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.storageObjectClient = storageObjectClient;
        this.s3StorageProperties = s3StorageProperties;
        if (transactionTemplate != null && transactionTemplate.getTransactionManager() != null) {
            TransactionTemplate readOnly = new TransactionTemplate(transactionTemplate.getTransactionManager());
            readOnly.setReadOnly(true);
            this.readTxTemplate = readOnly;
            this.writeTxTemplate = new TransactionTemplate(transactionTemplate.getTransactionManager());
        } else {
            this.readTxTemplate = transactionTemplate;
            this.writeTxTemplate = transactionTemplate;
        }
    }

    @Autowired
    public AttachmentService(
            AttachmentRepository attachmentRepository,
            AccessPolicy accessPolicy,
            StorageProvider storageProvider,
            JdbcTemplate jdbcTemplate,
            ObjectProvider<StorageObjectClient> storageObjectClientProvider,
            ObjectProvider<S3StorageProperties> s3StoragePropertiesProvider,
            ObjectProvider<TransactionTemplate> transactionTemplateProvider,
            AttachmentScanner scanner,
            ObjectProvider<RealtimeEventPublisher> realtimeEventPublisherProvider) {
        this(
                attachmentRepository,
                accessPolicy,
                storageProvider,
                jdbcTemplate,
                storageObjectClientProvider != null ? storageObjectClientProvider.getIfAvailable() : null,
                s3StoragePropertiesProvider != null ? s3StoragePropertiesProvider.getIfAvailable() : null,
                transactionTemplateProvider != null ? transactionTemplateProvider.getIfAvailable() : null,
                scanner,
                realtimeEventPublisherProvider != null ? realtimeEventPublisherProvider.getIfAvailable() : null
        );
    }

    @Transactional
    public UploadRequestResponse requestUpload(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UploadRequestCommand command) {

        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);

        if (command == null) {
            throw StorageException.validationFailed("Upload request command must not be null");
        }

        // Validate file size: 0 <= file_size <= 20971520
        if (command.fileSize() == null || command.fileSize() < 0 || command.fileSize() > MAX_FILE_SIZE) {
            throw StorageException.invalidFileSize("File size must be between 0 and 20971520 bytes (20MB)");
        }

        // Validate MIME type against whitelist
        if (command.contentType() == null || !ALLOWED_MIME_TYPES.contains(command.contentType().toLowerCase())) {
            throw StorageException.unsupportedMediaType("Unsupported content type: " + command.contentType());
        }

        // Validate SHA-256 regex: ^[0-9a-f]{64}$
        if (command.sha256() == null || !SHA256_PATTERN.matcher(command.sha256()).matches()) {
            throw StorageException.invalidChecksum("SHA-256 checksum must match ^[0-9a-f]{64}$");
        }

        // Validate kind and parentId
        if (command.kind() == null) {
            throw StorageException.validationFailed("Attachment kind must not be null");
        }
        if (command.parentId() == null) {
            throw StorageException.invalidParentTarget("Parent ID is required for attachment");
        }

        // Visibility constraint: CHECK (visibility <> 'CLIENT_SHARED' OR scan_status = 'CLEAN')
        // While scan_status is PENDING, visibility cannot be CLIENT_SHARED.
        if (command.visibility() == Attachment.Visibility.CLIENT_SHARED) {
            throw StorageException.validationFailed("Attachment cannot have CLIENT_SHARED visibility while scan status is PENDING");
        }

        if (command.kind() != Attachment.Kind.CHAT_FILE && !scope.hasAnyRole(FILE_UPLOADERS)) {
            throw StorageException.accessDenied("Project file upload requires a contributor role");
        }
        UUID workItemId = null;
        UUID chatMessageId = null;
        UUID reportId = null;
        UUID ciRunId = null;

        switch (command.kind()) {
            case TASK_FILE -> {
                workItemId = command.parentId();
                Integer count = jdbcTemplate.queryForObject(
                        "SELECT COUNT(1) FROM work_items WHERE id = ? AND project_id = ? AND deleted_at IS NULL",
                        Integer.class, workItemId, projectId
                );
                if (count == null || count == 0) {
                    throw StorageException.invalidParentTarget("Work item not found in this project: " + workItemId);
                }
            }
            case CHAT_FILE -> {
                chatMessageId = command.parentId();
                requireChatMessage(scope, chatMessageId, true);
            }
            case REPORT_EXPORT -> {
                reportId = command.parentId();
                Integer count = jdbcTemplate.queryForObject(
                        "SELECT COUNT(1) FROM reports WHERE id = ? AND project_id = ?",
                        Integer.class, reportId, projectId
                );
                if (count == null || count == 0) {
                    throw StorageException.invalidParentTarget("Report not found in this project: " + reportId);
                }
            }
            case CI_ARTIFACT -> {
                ciRunId = command.parentId();
                Integer count = jdbcTemplate.queryForObject(
                        "SELECT COUNT(1) FROM ci_runs WHERE id = ? AND project_id = ?",
                        Integer.class, ciRunId, projectId
                );
                if (count == null || count == 0) {
                    throw StorageException.invalidParentTarget("CI run not found in this project: " + ciRunId);
                }
            }
        }

        String sanitizedFilename = command.filename() != null
                ? command.filename().replaceAll("[^a-zA-Z0-9._-]", "_").replaceAll("\\.{2,}", ".")
                : "attachment";
        String storageKey = String.format("workspaces/%s/projects/%s/attachments/%s/%s",
                workspaceId, projectId, UUID.randomUUID(), sanitizedFilename);

        Attachment attachment = new Attachment();
        attachment.setWorkspaceId(workspaceId);
        attachment.setProjectId(projectId);
        attachment.setWorkItemId(workItemId);
        attachment.setChatMessageId(chatMessageId);
        attachment.setReportId(reportId);
        attachment.setCiRunId(ciRunId);
        attachment.setUploadedBy(principal.userId());
        attachment.setKind(command.kind());
        attachment.setStorageKey(storageKey);
        attachment.setFilename(command.filename());
        attachment.setContentType(command.contentType().toLowerCase());
        attachment.setFileSize(command.fileSize());
        attachment.setSha256(command.sha256());
        attachment.setVisibility(Attachment.Visibility.INTERNAL);
        attachment.setScanStatus(Attachment.ScanStatus.PENDING);
        attachment.setVersion(0L);

        Attachment saved = attachmentRepository.save(attachment);

        String uploadUrl = storageProvider.generatePresignedUploadUrl(storageKey, command.contentType(), PRESIGNED_EXPIRY_SECONDS);

        return new UploadRequestResponse(
                saved.getId(),
                storageKey,
                uploadUrl,
                PRESIGNED_EXPIRY_SECONDS,
                saved.getScanStatus(),
                saved.getVisibility()
        );
    }

    private record UploadSnapshot(String key, String sha256, long size, String contentType, Long version) {}

    /** Read, scan and publish a private copy outside the DB transaction. A replay of
     * the original signed PUT cannot replace bytes on the verified key. */
    public Attachment confirmUpload(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID attachmentId,
            Attachment.Visibility targetVisibility) {

        UploadSnapshot upload = inReadTx(() -> {
            ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
            Attachment attachment = findLive(attachmentId, workspaceId, projectId);
            requireConfirmation(attachment, scope, targetVisibility);
            if (attachment.getScanStatus() == Attachment.ScanStatus.CLEAN) return null;
            return new UploadSnapshot(attachment.getStorageKey(), attachment.getSha256(),
                    attachment.getFileSize(), attachment.getContentType(), attachment.getVersion());
        });

        boolean clean = true;
        String publishedKey = null;
        if (upload != null) {
            if (storageObjectClient == null || scanner == null) {
                throw StorageException.storageUnavailable("File verification unavailable");
            }
            if (shouldVerifyRemoteObject() && !storageObjectClient.verifyObjectExists(
                    storageProvider.generatePresignedHeadUrl(upload.key(), PRESIGNED_EXPIRY_SECONDS))) {
                throw StorageException.storageObjectMissing("Uploaded object not found");
            }
            if (upload.size() < 0 || upload.size() > MAX_FILE_SIZE) {
                throw StorageException.invalidFileSize("Invalid declared size");
            }
            byte[] bytes = storageObjectClient.readObject(
                    storageProvider.generatePresignedDownloadUrl(upload.key(), PRESIGNED_EXPIRY_SECONDS),
                    Math.toIntExact(upload.size()));
            if (bytes.length != upload.size()) {
                throw StorageException.invalidFileSize("Uploaded size differs from the declared size");
            }
            if (!sha256(bytes).equals(upload.sha256())) {
                throw StorageException.invalidChecksum("Uploaded checksum differs from the declared checksum");
            }
            clean = scanner.isClean(bytes);
            if (clean) {
                String filename = upload.key().substring(upload.key().lastIndexOf('/') + 1);
                publishedKey = "workspaces/" + workspaceId + "/projects/" + projectId
                        + "/attachments/" + UUID.randomUUID() + "/" + filename;
                storageObjectClient.uploadObject(storageProvider.generatePresignedUploadUrl(
                        publishedKey, upload.contentType(), PRESIGNED_EXPIRY_SECONDS), bytes, upload.contentType());
            }
        }
        final String verifiedKey = publishedKey;
        final boolean accepted = clean;
        Attachment result = inWriteTx(() -> {
            ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
            Attachment attachment = findLive(attachmentId, workspaceId, projectId);
            requireConfirmation(attachment, scope, targetVisibility);
            if (attachment.getScanStatus() != Attachment.ScanStatus.CLEAN) {
                if (upload == null || !Objects.equals(attachment.getVersion(), upload.version())
                        || !attachment.getStorageKey().equals(upload.key())) {
                    throw StorageException.attachmentNotClean("Attachment changed during verification");
                }
                if (!accepted) {
                    attachment.setScanStatus(Attachment.ScanStatus.REJECTED);
                    return attachmentRepository.save(attachment);
                }
                if (!attachment.getStorageKey().equals(verifiedKey)) attachment.setStagingKey(attachment.getStorageKey());
                attachment.setStorageKey(verifiedKey);
                attachment.setScanStatus(Attachment.ScanStatus.CLEAN);
            }
            if (targetVisibility != null) attachment.setVisibility(targetVisibility);
            return attachmentRepository.save(attachment);
        });
        if (result.getScanStatus() != Attachment.ScanStatus.CLEAN) {
            throw StorageException.attachmentNotClean("Attachment rejected by scanner");
        }
        return result;
    }

    private Attachment findLive(UUID attachmentId, UUID workspaceId, UUID projectId) {
        return attachmentRepository.findByIdAndWorkspaceIdAndProjectId(attachmentId, workspaceId, projectId)
                .filter(attachment -> attachment.getDeletedAt() == null)
                .orElseThrow(() -> StorageException.attachmentNotFound("Attachment not found: " + attachmentId));
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    public Attachment confirmUpload(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID attachmentId) {
        return confirmUpload(principal, workspaceId, projectId, attachmentId, null);
    }

    /**
     * Registers a server-generated report export as a {@code CLEAN} {@code REPORT_EXPORT} attachment
     * and returns the saved entity along with a presigned download URL.
     */
    @Transactional
    public RegisteredReportExport registerUploadedReportExport(
            UUID workspaceId,
            UUID projectId,
            UUID reportId,
            UUID uploadedBy,
            String storageKey,
            String filename,
            String contentType,
            long fileSize,
            String sha256,
            Attachment.Visibility visibility) {

        Objects.requireNonNull(workspaceId, "workspaceId must not be null");
        Objects.requireNonNull(projectId, "projectId must not be null");
        Objects.requireNonNull(reportId, "reportId must not be null");
        StorageKeyValidator.requireValidKey(storageKey);

        if (filename == null || filename.isBlank()) {
            throw StorageException.validationFailed("Filename must not be blank");
        }
        String normalizedContentType = contentType != null ? contentType.strip().toLowerCase(Locale.ROOT) : "";
        if (!ALLOWED_MIME_TYPES.contains(normalizedContentType)) {
            throw StorageException.unsupportedMediaType("Unsupported content type: " + contentType);
        }
        if (fileSize < 0 || fileSize > MAX_FILE_SIZE) {
            throw StorageException.invalidFileSize("File size must be between 0 and 20971520 bytes (20MB)");
        }
        if (sha256 == null || !SHA256_PATTERN.matcher(sha256).matches()) {
            throw StorageException.invalidChecksum("SHA-256 checksum must match ^[0-9a-f]{64}$");
        }

        Attachment attachment = new Attachment();
        attachment.setWorkspaceId(workspaceId);
        attachment.setProjectId(projectId);
        attachment.setReportId(reportId);
        attachment.setUploadedBy(uploadedBy);
        attachment.setKind(Attachment.Kind.REPORT_EXPORT);
        attachment.setStorageKey(storageKey);
        attachment.setFilename(filename);
        attachment.setContentType(normalizedContentType);
        attachment.setFileSize(fileSize);
        attachment.setSha256(sha256);
        attachment.setVisibility(visibility != null ? visibility : Attachment.Visibility.INTERNAL);
        attachment.setScanStatus(Attachment.ScanStatus.CLEAN);
        attachment.setVersion(0L);

        Attachment saved = attachmentRepository.save(attachment);
        String downloadUrl = storageProvider.generatePresignedDownloadUrl(storageKey, PRESIGNED_EXPIRY_SECONDS);
        return new RegisteredReportExport(saved, downloadUrl, PRESIGNED_EXPIRY_SECONDS);
    }

    @Transactional(readOnly = true)
    public DownloadAttachmentResponse requestDownload(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID attachmentId) {

        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);

        Attachment attachment = attachmentRepository.findByIdAndWorkspaceIdAndProjectId(attachmentId, workspaceId, projectId)
                .orElseThrow(() -> StorageException.attachmentNotFound("Attachment not found: " + attachmentId));

        if (attachment.getDeletedAt() != null) {
            throw StorageException.attachmentNotFound("Attachment has been deleted: " + attachmentId);
        }

        if (attachment.getKind() == Attachment.Kind.CHAT_FILE) {
            requireChatMessage(scope, attachment.getChatMessageId(), false);
        } else {
            requireDownloadVisibility(scope, attachment);
        }

        if (attachment.getScanStatus() != Attachment.ScanStatus.CLEAN) {
            throw StorageException.attachmentNotClean("Attachment security scan is not CLEAN");
        }
        String downloadUrl = storageProvider.generatePresignedDownloadUrl(attachment.getStorageKey(), PRESIGNED_EXPIRY_SECONDS);

        return new DownloadAttachmentResponse(
                attachment.getId(),
                downloadUrl,
                PRESIGNED_EXPIRY_SECONDS
        );
    }

    @Transactional(readOnly = true)
    public List<ChatAttachmentMetadata> listChatAttachments(
            SessionService.Principal principal, UUID workspaceId, UUID projectId, UUID messageId) {
        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
        requireChatMessage(scope, messageId, false);
        return jdbcTemplate.query("""
                SELECT id, filename, content_type, file_size, scan_status
                FROM attachments
                WHERE workspace_id = ? AND project_id = ? AND chat_message_id = ?
                  AND kind = 'CHAT_FILE' AND deleted_at IS NULL
                  AND (scan_status = 'CLEAN' OR uploaded_by = ?)
                ORDER BY created_at, id
                """, (result, index) -> new ChatAttachmentMetadata(
                        result.getObject("id", UUID.class),
                        result.getString("filename"),
                        result.getString("content_type"),
                        result.getLong("file_size"),
                        Attachment.ScanStatus.valueOf(result.getString("scan_status"))
                ), workspaceId, projectId, messageId, scope.userId());
    }

    /**
     * Direct authenticated multipart upload for chat files supporting all file types up to 20 MiB.
     * Bytes are scanned when ClamAV is reachable (fail-closed in aws/prod mode) and stored in
     * {@code attachment_blobs} so downloads and inline image previews work consistently across
     * local development and cloud deployments.
     */
    public ChatAttachmentMetadata uploadChatAttachmentDirect(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID messageId,
            String originalFilename,
            String rawContentType,
            byte[] bytes) {

        if (bytes == null || bytes.length > MAX_FILE_SIZE) {
            throw StorageException.invalidFileSize("File size must be between 0 and 20971520 bytes (20MB)");
        }
        String displayFilename = sanitizeDisplayFilename(originalFilename);
        String contentType = normalizeAnyContentType(rawContentType);
        String digest = sha256(bytes);

        // Verify authorization before scanning or persisting
        UUID channelId = inReadTx(() -> {
            ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
            requireChatMessage(scope, messageId, true);
            return jdbcTemplate.queryForObject(
                    "SELECT channel_id FROM chat_messages WHERE id = ? AND workspace_id = ? AND project_id = ?",
                    UUID.class, messageId, workspaceId, projectId);
        });

        boolean clean = scanDirectUpload(bytes);
        String sanitizedKeyPart = displayFilename.replaceAll("[^a-zA-Z0-9._-]", "_").replaceAll("\\.{2,}", ".");
        if (sanitizedKeyPart.isBlank() || ".".equals(sanitizedKeyPart) || "..".equals(sanitizedKeyPart)) {
            sanitizedKeyPart = "attachment";
        }
        String storageKey = String.format("workspaces/%s/projects/%s/attachments/%s/%s",
                workspaceId, projectId, UUID.randomUUID(), sanitizedKeyPart);

        Attachment saved = inWriteTx(() -> {
            ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
            requireChatMessage(scope, messageId, true);
            jdbcTemplate.queryForObject("SELECT set_config('devsphere.actor_id', ?, true)", String.class, principal.userId().toString());

            Attachment attachment = new Attachment();
            attachment.setWorkspaceId(workspaceId);
            attachment.setProjectId(projectId);
            attachment.setChatMessageId(messageId);
            attachment.setUploadedBy(principal.userId());
            attachment.setKind(Attachment.Kind.CHAT_FILE);
            attachment.setStorageKey(storageKey);
            attachment.setFilename(displayFilename);
            attachment.setContentType(contentType);
            attachment.setFileSize((long) bytes.length);
            attachment.setSha256(digest);
            attachment.setVisibility(Attachment.Visibility.INTERNAL);
            attachment.setScanStatus(clean ? Attachment.ScanStatus.CLEAN : Attachment.ScanStatus.REJECTED);
            attachment.setVersion(0L);

            Attachment persisted = attachmentRepository.save(attachment);
            attachmentRepository.flush();
            if (clean) {
                jdbcTemplate.update(
                        "INSERT INTO attachment_blobs (attachment_id, data, created_at) VALUES (?, ?, now())",
                        persisted.getId(), bytes);
            }
            return persisted;
        });

        if (!clean) {
            throw StorageException.attachmentNotClean("Attachment rejected by security scanner");
        }
        if (realtimeEventPublisher != null && channelId != null) {
            realtimeEventPublisher.publishChatEvent(workspaceId, projectId, channelId,
                    RealtimeEventPublisher.EVENT_CHAT_CHANNEL_UPDATED,
                    java.util.Map.of("channelId", channelId, "messageId", messageId, "attachmentId", saved.getId()));
        }
        return new ChatAttachmentMetadata(
                saved.getId(),
                saved.getFilename(),
                saved.getContentType(),
                saved.getFileSize(),
                saved.getScanStatus()
        );
    }

    @Transactional(readOnly = true)
    public AttachmentBinary downloadAttachmentContent(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID attachmentId) {

        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
        Attachment attachment = attachmentRepository.findByIdAndWorkspaceIdAndProjectId(attachmentId, workspaceId, projectId)
                .filter(a -> a.getDeletedAt() == null)
                .orElseThrow(() -> StorageException.attachmentNotFound("Attachment not found: " + attachmentId));

        if (attachment.getKind() == Attachment.Kind.CHAT_FILE) {
            requireChatMessage(scope, attachment.getChatMessageId(), false);
        } else {
            requireDownloadVisibility(scope, attachment);
        }
        if (attachment.getScanStatus() != Attachment.ScanStatus.CLEAN) {
            throw StorageException.attachmentNotClean("Attachment security scan is not CLEAN");
        }

        List<byte[]> blobRows = jdbcTemplate.query(
                "SELECT data FROM attachment_blobs WHERE attachment_id = ?",
                (rs, rowNum) -> rs.getBytes("data"),
                attachmentId);
        byte[] data;
        if (!blobRows.isEmpty()) {
            data = blobRows.get(0);
        } else if (storageObjectClient != null) {
            String url = storageProvider.generatePresignedDownloadUrl(attachment.getStorageKey(), PRESIGNED_EXPIRY_SECONDS);
            data = storageObjectClient.readObject(url, Math.toIntExact(attachment.getFileSize()));
        } else {
            throw StorageException.storageObjectMissing("Attachment content is unavailable");
        }

        String normalizedType = normalizeAnyContentType(attachment.getContentType());
        boolean inlineSafe = INLINE_SAFE_IMAGE_TYPES.contains(normalizedType);
        return new AttachmentBinary(
                attachment.getId(),
                sanitizeDisplayFilename(attachment.getFilename()),
                normalizedType,
                data.length,
                data,
                inlineSafe
        );
    }

    private boolean scanDirectUpload(byte[] bytes) {
        if (scanner == null) {
            return true;
        }
        try {
            return scanner.isClean(bytes);
        } catch (StorageException ex) {
            if ("aws".equalsIgnoreCase(storageProvider.mode())) {
                throw ex;
            }
            log.warn("Local attachment scanner unavailable in {} mode; allowing direct chat file upload: {}",
                    storageProvider.mode(), ex.getMessage());
            return true;
        }
    }

    private static String sanitizeDisplayFilename(String raw) {
        if (raw == null || raw.isBlank()) {
            return "attachment";
        }
        String name = raw.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replaceAll("[\\r\\n\\t\\x00-\\x1F\\x7F]", "").strip();
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) {
            return "attachment";
        }
        return name.length() > 255 ? name.substring(0, 255) : name;
    }

    private static String normalizeAnyContentType(String raw) {
        if (raw == null || raw.isBlank()) {
            return "application/octet-stream";
        }
        String base = raw.split(";")[0].strip().toLowerCase(Locale.ROOT);
        if (base.length() > 120 || !SAFE_CONTENT_TYPE_PATTERN.matcher(base).matches()) {
            return "application/octet-stream";
        }
        return base;
    }

    private void requireConfirmation(Attachment attachment, ProjectScope scope, Attachment.Visibility targetVisibility) {
        if (attachment.getKind() == Attachment.Kind.CHAT_FILE) {
            requireChatMessage(scope, attachment.getChatMessageId(), true);
        } else if (!scope.hasAnyRole(FILE_UPLOADERS)) {
            throw StorageException.accessDenied("Project file confirmation requires a contributor role");
        }
        if (!scope.userId().equals(attachment.getUploadedBy())) {
            throw StorageException.accessDenied("Only the uploader can confirm this attachment");
        }
        if (targetVisibility == Attachment.Visibility.CLIENT_SHARED &&
                (!scope.hasRole(ProjectRole.PM) || attachment.getKind() == Attachment.Kind.CHAT_FILE
                        || attachment.getKind() == Attachment.Kind.REPORT_EXPORT)) {
            throw StorageException.accessDenied("This file cannot be shared using upload confirmation");
        }
        if (attachment.getScanStatus() == Attachment.ScanStatus.REJECTED) {
            throw StorageException.attachmentNotClean("This attachment was rejected");
        }
    }

    private void requireChatMessage(ProjectScope scope, UUID messageId, boolean writing) {
        if (!scope.hasAnyRole(writing ? CHAT_WRITERS : CHAT_READERS)) {
            throw StorageException.accessDenied("Chat attachment access denied");
        }
        Boolean allowed = jdbcTemplate.queryForObject("""
                SELECT EXISTS (
                    SELECT 1
                    FROM chat_messages m
                    JOIN chat_channels c ON c.id = m.channel_id
                                        AND c.workspace_id = m.workspace_id AND c.project_id = m.project_id
                    JOIN chat_channel_members cm ON cm.channel_id = c.id
                                                AND cm.workspace_id = c.workspace_id AND cm.project_id = c.project_id
                    WHERE m.id = ? AND m.workspace_id = ? AND m.project_id = ?
                      AND cm.user_id = ? AND m.deleted_at IS NULL
                      AND (c.type <> 'CLIENT_PM' OR ds_has_project_role(m.project_id, cm.user_id, 'PM'))
                      AND (NOT ? OR (c.archived_at IS NULL AND m.sender_kind = 'USER' AND m.sender_id = ?))
                )
                """, Boolean.class, messageId, scope.workspaceId(), scope.projectId(), scope.userId(), writing, scope.userId());
        if (!Boolean.TRUE.equals(allowed)) {
            throw StorageException.accessDenied("Chat attachment access denied");
        }
    }

    private void requireDownloadVisibility(ProjectScope scope, Attachment attachment) {
        boolean isClientOnly = scope.hasRole(ProjectRole.CLIENT) && !scope.hasAnyRole(ProjectRole.INTERNAL);

        if (isClientOnly) {
            if (attachment.getVisibility() == Attachment.Visibility.INTERNAL) {
                throw StorageException.accessDenied("CLIENT role cannot access INTERNAL attachments");
            }
        }

    }

    private boolean shouldVerifyRemoteObject() {
        return "aws".equalsIgnoreCase(storageProvider.mode())
                && s3StorageProperties != null
                && s3StorageProperties.isVerifyOnConfirm()
                && storageObjectClient != null;
    }

    private <T> T inReadTx(Supplier<T> action) {
        if (readTxTemplate != null) {
            return readTxTemplate.execute(status -> action.get());
        }
        return action.get();
    }

    private <T> T inWriteTx(Supplier<T> action) {
        if (writeTxTemplate != null) {
            return writeTxTemplate.execute(status -> action.get());
        }
        return action.get();
    }
}
