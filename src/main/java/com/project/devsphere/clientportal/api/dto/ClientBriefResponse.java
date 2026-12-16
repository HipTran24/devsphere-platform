package com.project.devsphere.clientportal.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ClientBriefResponse(UUID revision, Instant publishedAt, Publication publication) {
    public record Publication(
            String summary, List<Requirement> requirements, String forecastFinish, RiskLevel riskLevel, String riskSummary
    ) {}

    public record Requirement(String title, String acceptance) {}

    public enum RiskLevel { ON_TRACK, AT_RISK, DELAYED }
}
