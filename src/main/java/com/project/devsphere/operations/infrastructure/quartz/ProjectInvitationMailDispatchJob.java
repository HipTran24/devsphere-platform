package com.project.devsphere.operations.infrastructure.quartz;

import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.domain.BackgroundJob.JobKind;
import org.quartz.DisallowConcurrentExecution;
import org.quartz.JobExecutionContext;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.Map;

@DisallowConcurrentExecution
public class ProjectInvitationMailDispatchJob extends AbstractOperationsJob {
    public static final String NAME = "projectInvitationMailDispatch";
    private OutboxDispatcherService dispatcher;

    @Autowired
    public void setOutboxDispatcherService(OutboxDispatcherService dispatcher) {
        this.dispatcher = dispatcher;
    }

    @Override
    public String jobName() {
        return NAME;
    }

    @Override
    protected Map<String, Object> run(JobExecutionContext context) {
        var summary = dispatcher.dispatchKind(JobKind.PROJECT_INVITATION_EMAIL, 10);
        return Map.of("emailsProcessed", summary.claimed(), "failed", summary.failed());
    }
}
