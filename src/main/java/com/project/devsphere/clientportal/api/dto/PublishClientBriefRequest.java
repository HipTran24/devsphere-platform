package com.project.devsphere.clientportal.api.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record PublishClientBriefRequest(
        UUID expectedRevision,
        @NotBlank @Size(max = 2000) String summary,
        @NotNull @Size(max = 20) List<@NotNull @Valid Requirement> requirements,
        LocalDate forecastFinish,
        ClientBriefResponse.RiskLevel riskLevel,
        @Size(max = 1000) String riskSummary
) {
    public record Requirement(@NotBlank @Size(max = 150) String title, @NotBlank @Size(max = 600) String acceptance) {}
}
