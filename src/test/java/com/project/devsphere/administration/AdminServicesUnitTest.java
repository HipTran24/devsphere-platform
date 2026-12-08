package com.project.devsphere.administration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.administration.api.AccountAdministrationController;
import com.project.devsphere.administration.application.AccountAdministrationService;
import com.project.devsphere.administration.application.AdminException;
import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.codequality.application.QualityGateService;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.monitoring.application.CpmAnalyzer;
import com.project.devsphere.operations.api.OperationsAdminController;
import com.project.devsphere.operations.application.OperationsAdminService;
import com.project.devsphere.operations.application.OutboxDispatcherService;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import com.project.devsphere.operations.infrastructure.persistence.BackgroundJobRepository;
import com.project.devsphere.operations.infrastructure.persistence.JobQueue;
import com.project.devsphere.operations.infrastructure.quartz.QuartzJobManagementService;
import com.project.devsphere.planning.application.PlanProposalService;
import com.project.devsphere.planning.infrastructure.persistence.PlanProposalRepository;
import com.project.devsphere.resource.api.ResourceCapacitySnapshotReader;
import com.project.devsphere.solver.application.SchedulingSolver;
import com.project.devsphere.workitem.application.DependencyService;
import com.project.devsphere.workitem.application.WorkItemService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AdminServicesUnitTest {

    @Test
    @DisplayName("Legacy public constructors remain intact on admin and operations services and controllers")
    @SuppressWarnings("unchecked")
    void legacyPublicConstructorsRemainIntact() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        TransactionTemplate tx = mock(TransactionTemplate.class);
        ObjectProvider<ObjectMapper> mapperProvider = mock(ObjectProvider.class);
        when(mapperProvider.getIfAvailable(org.mockito.ArgumentMatchers.any())).thenReturn(new ObjectMapper());
        AccessPolicy accessPolicy = new AccessPolicy(jdbc);

        AccountAdministrationService adminService = new AccountAdministrationService(jdbc, tx, mapperProvider, accessPolicy);
        AccountAdministrationController adminController = new AccountAdministrationController(adminService, accessPolicy);

        OperationsAdminService opsService = new OperationsAdminService(
                mock(JobQueue.class),
                mock(BackgroundJobRepository.class),
                mock(OutboxDispatcherService.class),
                mock(QuartzJobManagementService.class),
                mock(AuditLogService.class),
                jdbc
        );
        OperationsAdminController opsController = new OperationsAdminController(opsService, accessPolicy);

        assertThat(adminService).isNotNull();
        assertThat(adminController).isNotNull();
        assertThat(opsService).isNotNull();
        assertThat(opsController).isNotNull();
        assertThat(opsService.realtime().activeWebSocketSessions()).isZero();
        assertThat(opsService.realtime().activeUsers()).isZero();
        assertThat(opsService.cacheStats().redisEnabled()).isFalse();

        CpmAnalyzer legacyCpm = new CpmAnalyzer(jdbc);
        WorkItemService legacyWorkItems = new WorkItemService(jdbc, accessPolicy, mock(QualityGateService.class));
        DependencyService legacyDeps = new DependencyService(jdbc, accessPolicy);
        PlanProposalService legacyProposals = new PlanProposalService(
                mock(PlanProposalRepository.class),
                accessPolicy,
                mock(ResourceCapacitySnapshotReader.class),
                mock(SchedulingSolver.class),
                jdbc,
                mock(EntityManager.class)
        );
        OperationsMetrics legacyMetrics = new OperationsMetrics(new SimpleMeterRegistry(), mock(ObjectProvider.class));
        assertThat(legacyCpm).isNotNull();
        assertThat(legacyWorkItems).isNotNull();
        assertThat(legacyDeps).isNotNull();
        assertThat(legacyProposals).isNotNull();
        assertThat(legacyMetrics).isNotNull();
    }

    @Test
    @DisplayName("Admin validation guards reject null identifiers cleanly")
    @SuppressWarnings("unchecked")
    void rejectsNullIdentifiers() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        TransactionTemplate tx = mock(TransactionTemplate.class);
        ObjectProvider<ObjectMapper> mapperProvider = mock(ObjectProvider.class);
        when(mapperProvider.getIfAvailable(org.mockito.ArgumentMatchers.any())).thenReturn(new ObjectMapper());
        AccountAdministrationService adminService = new AccountAdministrationService(
                jdbc, tx, mapperProvider, new AccessPolicy(jdbc));

        assertThatThrownBy(() -> adminService.getUserDetail(null))
                .isInstanceOf(AdminException.class)
                .hasMessageContaining("userId");
        assertThatThrownBy(() -> adminService.getUserSessions(null))
                .isInstanceOf(AdminException.class)
                .hasMessageContaining("userId");
    }
}
