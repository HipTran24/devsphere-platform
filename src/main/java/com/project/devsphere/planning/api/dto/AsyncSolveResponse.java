package com.project.devsphere.planning.api.dto;

import java.util.UUID;

public record AsyncSolveResponse(
        UUID jobId,
        String status
) {}
