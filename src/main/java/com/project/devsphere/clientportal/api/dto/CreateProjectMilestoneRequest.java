package com.project.devsphere.clientportal.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;

public record CreateProjectMilestoneRequest(
        @NotBlank @Size(max = 24) @Pattern(regexp = "^[A-Z0-9]+(-[A-Z0-9]+)*$") String code,
        @NotBlank @Size(max = 160) String name,
        @Size(max = 2000) String description,
        @NotNull LocalDate dueDate
) {}
