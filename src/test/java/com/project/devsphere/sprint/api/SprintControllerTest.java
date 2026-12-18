package com.project.devsphere.sprint.api;

import com.project.devsphere.sprint.application.SprintProgressService;
import com.project.devsphere.sprint.application.SprintService;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class SprintControllerTest {
    @Test
    void unknownDatabaseConstraintReturnsSafeConflict() {
        var controller = new SprintController(mock(SprintService.class), mock(SprintProgressService.class));
        var response = controller.handleDataIntegrityViolation(
                new DataIntegrityViolationException("JDBC UPDATE sprints violated internal_check"));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody().getDetail()).isEqualTo("Sprint change conflicts with existing data");
    }
}
