package com.project.devsphere.reporting.api.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public record UpdateReportDraftRequest(
        @NotNull @Min(0) Long expectedVersion,
        @Valid @NotNull CreateReportRequest draft
) {}
