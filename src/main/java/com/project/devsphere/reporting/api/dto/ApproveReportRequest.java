package com.project.devsphere.reporting.api.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public record ApproveReportRequest(@NotNull @Min(0) Long expectedVersion) {}
