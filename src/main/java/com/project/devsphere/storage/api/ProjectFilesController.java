package com.project.devsphere.storage.api;

import com.project.devsphere.identity.application.SessionService.Principal;
import com.project.devsphere.storage.application.ProjectFiles;
import com.project.devsphere.storage.application.StorageException;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1")
public class ProjectFilesController {
    private static final String FILES="/workspaces/{ws}/projects/{project}/files";
    private static final String POLICY="/admin/project-file-retention";
    private final ProjectFiles files;

    public ProjectFilesController(ProjectFiles files) { this.files=files; }

    @GetMapping(FILES)
    public ProjectFiles.Library list(@AuthenticationPrincipal Principal actor, @PathVariable UUID ws,
            @PathVariable UUID project, @RequestParam(defaultValue="") String q,
            @RequestParam(defaultValue="false") boolean mine, @RequestParam(defaultValue="") String kind,
            @RequestParam(defaultValue="0") int offset) {
        return files.list(actor,ws,project,q,mine,kind,offset);
    }

    @DeleteMapping(FILES+"/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@AuthenticationPrincipal Principal actor, @PathVariable UUID ws,
                       @PathVariable UUID project, @PathVariable UUID id) {
        files.remove(actor,ws,project,id);
    }

    @GetMapping(POLICY)
    public ProjectFiles.Policy get(@AuthenticationPrincipal Principal actor) { return files.read(actor); }

    public record Update(@NotNull Boolean forever, Integer days, @NotNull Long version) {}

    @PatchMapping(POLICY)
    public ProjectFiles.Policy save(@AuthenticationPrincipal Principal actor, @RequestBody @Valid Update change) {
        if (change.forever()!=(change.days()==null)) throw StorageException.validationFailed("Specify a duration or forever");
        return files.save(actor,change.days(),change.version());
    }

    @ExceptionHandler(StorageException.class)
    public ProblemDetail storage(StorageException error) {
        return ProblemDetail.forStatusAndDetail(error.getStatus(),error.getMessage());
    }

    @ExceptionHandler(WorkspaceProjectException.class)
    public ProblemDetail conflict(WorkspaceProjectException error) {
        return ProblemDetail.forStatusAndDetail(error.getStatus(),error.getMessage());
    }
}
