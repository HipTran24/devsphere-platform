package com.project.devsphere.planning.api.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public record ProjectScheduleHistoryResponse(String timeZone, Integer baselineVersion, List<Version> versions) {
    public record Version(
            int number,
            Instant savedAt,
            LocalDate plannedFinish,
            LocalDate forecastFinish,
            List<ProjectScheduleResponse.Entry> entries
    ) {}
}
