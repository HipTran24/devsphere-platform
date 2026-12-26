package com.project.devsphere.operations.infrastructure.quartz;

import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.domain.BackgroundJob.JobKind;
import org.quartz.DisallowConcurrentExecution;
import org.quartz.JobExecutionContext;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.Map;

@DisallowConcurrentExecution
public class ScheduleSolveDispatchJob extends AbstractOperationsJob {
    public static final String NAME = "scheduleSolveDispatch";

    @Autowired
    private OutboxDispatcherService dispatcher;

    @Override
    public String jobName() {
        return NAME;
    }

    @Override
    protected Map<String, Object> run(JobExecutionContext context) {
        var summary = dispatcher.dispatchKind(JobKind.SCHEDULE_SOLVE, 1);
        return Map.of("schedulesProcessed", summary.claimed(), "failed", summary.failed());
    }
}
