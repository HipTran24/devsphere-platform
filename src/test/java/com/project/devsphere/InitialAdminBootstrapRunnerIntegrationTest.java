package com.project.devsphere;

import com.project.devsphere.identity.application.InitialAdminBootstrapRunner;
import com.project.devsphere.identity.application.InitialAdminBootstrapRunner.Outcome;
import com.project.devsphere.identity.application.SessionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(properties = {
        "devsphere.database.manage-runtime-privileges=false",
        "devsphere.auth.mail.from=devsphere@example.test",
        "spring.mail.host=localhost",
        "spring.mail.port=2525",
        "devsphere.auth.mail.initial-delay-ms=600000",
        "spring.quartz.auto-startup=false"
})
class InitialAdminBootstrapRunnerIntegrationTest {

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate transactionTemplate;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private SessionService sessionService;
    @MockitoBean private JavaMailSender mailSender;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DevsphereApplicationTests.database(registry);
    }

    @BeforeEach
    void cleanDatabase() {
        List<String> tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'",
                String.class
        );
        if (!tables.isEmpty()) {
            jdbc.execute("TRUNCATE TABLE " + String.join(", ", tables) + " RESTART IDENTITY CASCADE");
        }
    }

    @Test
    @DisplayName("Blank bootstrap config skips without creating users")
    void blankConfigSkips() {
        var runner = new InitialAdminBootstrapRunner(jdbc, transactionTemplate, passwordEncoder, "", "", "System Admin");
        assertThat(runner.bootstrapIfConfigured()).isEqualTo(Outcome.SKIPPED);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Integer.class)).isZero();
    }

    @Test
    @DisplayName("Creates ACTIVE verified ADMIN account, supports login, and never overwrites existing password on rerun")
    void createsAdminIdempotentlyAndPreservesExistingPassword() {
        String email = "bootstrap-admin@example.test";
        String initialSecret = "InitialAdminPass123!";
        String rotatedSecret = "DifferentPass456!";

        var firstRun = new InitialAdminBootstrapRunner(
                jdbc, transactionTemplate, passwordEncoder, email, initialSecret, "VPS Admin");
        assertThat(firstRun.bootstrapIfConfigured()).isEqualTo(Outcome.CREATED);

        Map<String, Object> row = jdbc.queryForMap(
                "SELECT email::text AS email, display_name, system_role, status, email_verified_at FROM users WHERE email = ?::citext",
                email
        );
        assertThat(row.get("email")).isEqualTo(email);
        assertThat(row.get("display_name")).isEqualTo("VPS Admin");
        assertThat(row.get("system_role")).isEqualTo("ADMIN");
        assertThat(row.get("status")).isEqualTo("ACTIVE");
        assertThat(row.get("email_verified_at")).isNotNull();

        SessionService.Attempt login = sessionService.login(email, initialSecret);
        assertThat(login.outcome()).isEqualTo(SessionService.Outcome.SUCCESS);

        var secondRun = new InitialAdminBootstrapRunner(
                jdbc, transactionTemplate, passwordEncoder, email, rotatedSecret, "VPS Admin");
        assertThat(secondRun.bootstrapIfConfigured()).isEqualTo(Outcome.ALREADY_EXISTS);

        assertThat(sessionService.login(email, initialSecret).outcome()).isEqualTo(SessionService.Outcome.SUCCESS);
        assertThat(sessionService.login(email, rotatedSecret).outcome()).isEqualTo(SessionService.Outcome.INVALID_CREDENTIALS);
    }

    @Test
    @DisplayName("Promotes existing passwordless USER account to ACTIVE ADMIN and sets initial password")
    void promotesExistingPasswordlessUser() {
        UUID existingId = UUID.randomUUID();
        String email = "oauth-only-admin@example.test";
        String initialSecret = "PromotedAdminPass123!";
        jdbc.update(
                """
                INSERT INTO users (id, email, password_hash, display_name, system_role, status, email_verified_at, created_at, updated_at, version)
                VALUES (?, ?::citext, NULL, 'OAuth User', 'USER', 'PENDING', NULL, clock_timestamp(), clock_timestamp(), 0)
                """,
                existingId, email
        );

        var runner = new InitialAdminBootstrapRunner(
                jdbc, transactionTemplate, passwordEncoder, email, initialSecret, "System Admin");
        assertThat(runner.bootstrapIfConfigured()).isEqualTo(Outcome.PROMOTED);

        Map<String, Object> row = jdbc.queryForMap(
                "SELECT id, system_role, status, email_verified_at FROM users WHERE email = ?::citext",
                email
        );
        assertThat(row.get("id")).isEqualTo(existingId);
        assertThat(row.get("system_role")).isEqualTo("ADMIN");
        assertThat(row.get("status")).isEqualTo("ACTIVE");
        assertThat(row.get("email_verified_at")).isNotNull();
        assertThat(sessionService.login(email, initialSecret).outcome()).isEqualTo(SessionService.Outcome.SUCCESS);
    }

    @Test
    @DisplayName("Rejects half-configured or placeholder bootstrap credentials")
    void rejectsInvalidOrPlaceholderConfig() {
        var missingPassword = new InitialAdminBootstrapRunner(
                jdbc, transactionTemplate, passwordEncoder, "admin@example.test", "", "Admin");
        assertThatThrownBy(missingPassword::bootstrapIfConfigured)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("BOOTSTRAP_ADMIN_PASSWORD");

        var placeholderPassword = new InitialAdminBootstrapRunner(
                jdbc, transactionTemplate, passwordEncoder, "admin@example.test", "replace-with-initial-admin-password", "Admin");
        assertThatThrownBy(placeholderPassword::bootstrapIfConfigured)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("placeholder");
    }
}
