package com.project.devsphere.storage.api.dto;

import com.project.devsphere.storage.domain.Attachment;
import java.util.UUID;

public record ChatAttachmentMetadata(
        UUID id,
        String filename,
        String contentType,
        long fileSize,
        Attachment.ScanStatus scanStatus
) {}
