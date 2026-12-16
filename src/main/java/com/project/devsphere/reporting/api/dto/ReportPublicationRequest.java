package com.project.devsphere.reporting.api.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record ReportPublicationRequest(
        @NotNull @Min(0) Long expectedVersion,
        boolean visibleToClient,
        @Size(max = 3000) String clientSummary,
        @Valid ForecastSelection forecast
) {
    public record ForecastSelection(@Min(1) int beforeVersion, @Min(1) int afterVersion) {}
}
