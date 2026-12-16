package com.project.devsphere.planning.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ProjectScheduleResponse(
        String timeZone,
        ScheduleVersion scheduleVersion,
        List<Entry> entries
) {
    public record ScheduleVersion(UUID id, int number) {}

    public record Entry(
            UUID workItemId,
            String itemKey,
            String title,
            String status,
            Instant startAt,
            Instant finishAt,
            boolean frozen
    ) {}
}
