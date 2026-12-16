package com.project.devsphere.planning.api.dto;

import java.time.LocalDate;
import java.util.UUID;

public record PendingDeadlineReviewResponse(UUID proposalId, LocalDate proposedDeadline) {}
