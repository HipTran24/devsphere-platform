package com.project.devsphere.gitintegration.api.dto;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

public record LinkGitHubActivityRequest(@NotNull UUID workItemId) {}
