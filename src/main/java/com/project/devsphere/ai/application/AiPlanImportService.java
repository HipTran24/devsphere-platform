package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiJob;
import com.project.devsphere.ai.infrastructure.persistence.AiJobRepository;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.workitem.api.dto.CreateDependencyRequest;
import com.project.devsphere.workitem.api.dto.CreateWorkItemRequest;
import com.project.devsphere.workitem.api.dto.WorkItemResponse;
import com.project.devsphere.workitem.application.DependencyService;
import com.project.devsphere.workitem.application.WorkItemService;
import com.project.devsphere.workitem.domain.WorkItem;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

@Service
public class AiPlanImportService {
    public record Selection(@NotEmpty @Size(max = 20) List<@NotNull @Valid Task> items) {}
    public record Task(@NotBlank @Size(max = 64) String key,
                       @NotBlank @Size(max = 255) String title,
                       @Size(max = 8000) String description,
                       @NotNull @Positive Integer estimateMinutes,
                       WorkItem.WorkKind workKind, WorkItem.Priority priority) {}

    private final JdbcTemplate jdbc;
    private final AccessPolicy access;
    private final AiJobRepository jobs;
    private final WorkItemService workItems;
    private final DependencyService dependencies;

    public AiPlanImportService(JdbcTemplate jdbc, AccessPolicy access, AiJobRepository jobs,
                               WorkItemService workItems, DependencyService dependencies) {
        this.jdbc = jdbc;
        this.access = access;
        this.jobs = jobs;
        this.workItems = workItems;
        this.dependencies = dependencies;
    }

    @Transactional
    public Map<String, Object> importPlan(SessionService.Principal principal, UUID workspaceId,
                                          UUID projectId, UUID jobId, Selection selection) {
        access.requireProjectRole(principal, workspaceId, projectId, ProjectRole.PM);
        // Serialize retries before reading the persisted receipt, including simultaneous submissions.
        if (jdbc.queryForList("""
                SELECT id FROM ai_jobs WHERE id = ? AND workspace_id = ? AND project_id = ?
                AND requested_by = ? FOR UPDATE
                """, UUID.class, jobId, workspaceId, projectId, principal.userId()).isEmpty()) {
            throw AiException.notFound("Plan not found");
        }
        AiJob job = jobs.findByIdAndProjectId(jobId, projectId)
                .orElseThrow(() -> AiException.notFound("Plan not found"));
        if (job.getJobType() != AiJob.JobType.REQUIREMENT_PLAN || job.getStatus() != AiJob.Status.SUCCESS
                || job.getValidationStatus() != AiJob.ValidationStatus.VALID
                || !ProjectAiAction.VERSION.equals(job.getPromptVersion())
                || !"PROJECT_ACTION".equals(job.getInputRefs().get("source"))
                || !(job.getInputRefs().get("requirement") instanceof Map<?, ?> ref)
                || !(ref.get("version") instanceof Number version)
                || !(ref.get("id") instanceof String id)) {
            throw AiException.validationFailed("This job cannot create tasks");
        }
        if (job.getValidationReport().get("backlogImport") instanceof Map<?, ?> receipt) {
            return Map.of("items", receipt.get("items"), "dependencyCount", receipt.get("dependencyCount"));
        }

        UUID requirementId = UUID.fromString(id);
        if (jdbc.queryForList("""
                SELECT id FROM requirements WHERE id = ? AND project_id = ? AND version = ?
                AND kind = 'REQUIREMENT' AND status NOT IN ('ARCHIVED','REJECTED') FOR UPDATE
                """, UUID.class, requirementId, projectId, version.longValue()).isEmpty()) {
            throw AiException.conflict("PLAN_STALE", "The requirement changed. Generate a new plan.");
        }

        Map<String, Set<String>> graph = dependencyGraph(job, selection);
        Set<String> titles = new HashSet<>(jdbc.queryForList("""
                SELECT lower(trim(title)) FROM work_items WHERE project_id = ? AND requirement_id = ? AND deleted_at IS NULL
                """, String.class, projectId, requirementId));
        Map<String, WorkItemResponse> created = new LinkedHashMap<>();
        for (Task task : selection.items()) {
            if (!titles.add(task.title().strip().toLowerCase(Locale.ROOT))) {
                throw AiException.conflict("DUPLICATE_TASK", "A task with this title already exists for this requirement.");
            }
            created.put(task.key(), workItems.createWorkItem(principal, workspaceId, projectId,
                    new CreateWorkItemRequest(WorkItem.Type.TASK, task.title().strip(), task.description(),
                            task.workKind(), null, requirementId, null, null, task.priority(), null,
                            task.estimateMinutes(), null, null, null)));
        }
        int count = 0;
        for (var entry : created.entrySet()) {
            for (String predecessor : graph.get(entry.getKey())) {
                dependencies.addDependency(principal, workspaceId, projectId,
                        new CreateDependencyRequest(created.get(predecessor).id(), entry.getValue().id(), null, null));
                count++;
            }
        }
        Map<String, Object> receipt = Map.of("items", created.entrySet().stream().map(entry -> Map.of(
                "key", entry.getKey(), "id", entry.getValue().id().toString(), "itemKey", entry.getValue().itemKey()
        )).toList(), "dependencyCount", count);
        var report = new LinkedHashMap<>(job.getValidationReport());
        report.put("backlogImport", receipt);
        job.setValidationReport(report);
        return receipt;
    }

    // Only stored plan edges may be created. Each predecessor must be earlier and selected.
    private Map<String, Set<String>> dependencyGraph(AiJob job, Selection selection) {
        if (job.getOutputJson() == null || !(job.getOutputJson().get("items") instanceof List<?> items)
                || items.isEmpty() || items.size() > 20) {
            throw AiException.validationFailed("Invalid plan items");
        }
        Map<String, Set<String>> graph = new LinkedHashMap<>();
        for (Object raw : items) {
            if (!(raw instanceof Map<?, ?> row) || !(row.get("key") instanceof String key)
                    || key.isBlank() || graph.containsKey(key) || !(row.get("dependsOn") instanceof List<?> deps)) {
                throw AiException.validationFailed("Invalid plan item");
            }
            Set<String> predecessors = new LinkedHashSet<>();
            for (Object dep : deps) {
                if (!(dep instanceof String predecessor) || !graph.containsKey(predecessor)) {
                    throw AiException.validationFailed("Invalid plan dependency");
                }
                predecessors.add(predecessor);
            }
            graph.put(key, predecessors);
        }
        Set<String> keys = new HashSet<>();
        for (Task task : selection.items()) {
            if (!keys.add(task.key()) || !graph.containsKey(task.key())) {
                throw AiException.invalidInput("Unknown or duplicate task key");
            }
        }
        if (keys.stream().anyMatch(key -> !keys.containsAll(graph.get(key)))) {
            throw AiException.invalidInput("Select all required predecessors.");
        }
        return graph;
    }
}
