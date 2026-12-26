package com.project.devsphere.ai.api.dto;

import com.project.devsphere.ai.domain.AiJob;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;
import java.util.UUID;

/** Only selectors cross the UI boundary. Observations, prompts and model choices come from the server. */
public record RunProjectAiRequest(
        @NotNull AiJob.JobType jobType,
        UUID targetId,
        @Pattern(regexp = "en|vi") String locale,
        LocalDate periodStart,
        LocalDate periodEnd,
        Boolean scanRepository
) {}
