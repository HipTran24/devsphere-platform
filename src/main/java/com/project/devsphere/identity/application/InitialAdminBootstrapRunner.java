package com.project.devsphere.identity.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

/**
 * Idempotently provisions or promotes an initial System Admin account from environment
 * configuration ({@code BOOTSTRAP_ADMIN_EMAIL} and {@code BOOTSTRAP_ADMIN_PASSWORD}).
 *
 * <p>Designed for fresh production and VPS deployments where {@code devsphere.seed.demo.enabled}
 * is hard-pinned to {@code false}. Never logs raw passwords and never overwrites an existing
 * password hash once configured.</p>
 */
@Component
public class InitialAdminBootstrapRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(InitialAdminBootstrapRunner.class);
    private static final int MAX_EMAIL_LENGTH = 320;
    private static final int MAX_PASSWORD_LENGTH = 128;
    private static final int MAX_DISPLAY_NAME_LENGTH = 120;

    public enum Outcome {
        SKIPPED,
        CREATED,
        PROMOTED,
        ALREADY_EXISTS
    }

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final PasswordEncoder passwordEncoder;
    private final String configuredEmail;
    private final String configuredPassword;
    private final String configuredDisplayName;

    public InitialAdminBootstrapRunner(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            PasswordEncoder passwordEncoder,
            @Value("${devsphere.bootstrap.admin.email:}") String configuredEmail,
            @Value("${devsphere.bootstrap.admin.password:}") String configuredPassword,
            @Value("${devsphere.bootstrap.admin.display-name:System Admin}") String configuredDisplayName) {
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.transactionTemplate = Objects.requireNonNull(transactionTemplate, "transactionTemplate must not be null");
        this.passwordEncoder = Objects.requireNonNull(passwordEncoder, "passwordEncoder must not be null");
        this.configuredEmail = configuredEmail;
        this.configuredPassword = configuredPassword;
        this.configuredDisplayName = configuredDisplayName;
    }

    @Override
    public void run(ApplicationArguments args) {
        bootstrapIfConfigured();
    }

    public Outcome bootstrapIfConfigured() {
        boolean emailBlank = configuredEmail == null || configuredEmail.isBlank();
        boolean passwordBlank = configuredPassword == null || configuredPassword.isBlank();
        if (emailBlank && passwordBlank) {
            return Outcome.SKIPPED;
        }
        if (emailBlank || passwordBlank) {
            throw new IllegalStateException(
                    "Both BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be configured together.");
        }

        String normalizedEmail = normalizeAndValidateEmail(configuredEmail);
        String password = validatePassword(configuredPassword);
        String displayName = normalizeDisplayName(configuredDisplayName, normalizedEmail);

        // Compute Argon2id password hash outside the DB transaction only when needed.
        ExistingUser probe = findUser(normalizedEmail);
        String computedHash = (probe == null || !probe.hasPassword())
                ? passwordEncoder.encode(password)
                : null;

        Outcome outcome = Objects.requireNonNull(transactionTemplate.execute(status -> {
            ExistingUser existing = lockUserByEmail(normalizedEmail);
            if (existing == null) {
                UUID userId = UUID.randomUUID();
                String hash = computedHash != null ? computedHash : passwordEncoder.encode(password);
                setAuditActor(userId);
                jdbcTemplate.update(
                        """
                        INSERT INTO users (
                            id, email, password_hash, display_name, system_role, status,
                            email_verified_at, created_at, updated_at, version
                        ) VALUES (?, ?::citext, ?, ?, 'ADMIN', 'ACTIVE', clock_timestamp(), clock_timestamp(), clock_timestamp(), 0)
                        """,
                        userId,
                        normalizedEmail,
                        hash,
                        displayName
                );
                return Outcome.CREATED;
            }

            boolean alreadyAdmin = "ADMIN".equalsIgnoreCase(existing.systemRole());
            boolean alreadyActive = "ACTIVE".equalsIgnoreCase(existing.status());
            if (alreadyAdmin && alreadyActive && existing.verified() && existing.hasPassword()) {
                return Outcome.ALREADY_EXISTS;
            }

            setAuditActor(existing.id());
            if (!existing.hasPassword()) {
                String hash = computedHash != null ? computedHash : passwordEncoder.encode(password);
                jdbcTemplate.update(
                        """
                        UPDATE users
                        SET system_role = 'ADMIN',
                            status = 'ACTIVE',
                            email_verified_at = COALESCE(email_verified_at, clock_timestamp()),
                            password_hash = COALESCE(password_hash, ?),
                            updated_at = clock_timestamp(),
                            version = version + 1
                        WHERE id = ?
                        """,
                        hash,
                        existing.id()
                );
            } else {
                jdbcTemplate.update(
                        """
                        UPDATE users
                        SET system_role = 'ADMIN',
                            status = 'ACTIVE',
                            email_verified_at = COALESCE(email_verified_at, clock_timestamp()),
                            updated_at = clock_timestamp(),
                            version = version + 1
                        WHERE id = ?
                        """,
                        existing.id()
                );
            }
            return Outcome.PROMOTED;
        }));

        if (outcome == Outcome.CREATED) {
            log.info("Provisioned initial system admin account from bootstrap configuration.");
        } else if (outcome == Outcome.PROMOTED) {
            log.info("Ensured configured bootstrap account has ACTIVE ADMIN privileges.");
        }
        return outcome;
    }

    private ExistingUser findUser(String normalizedEmail) {
        try {
            return jdbcTemplate.queryForObject(
                    """
                    SELECT id, system_role, status,
                           (password_hash IS NOT NULL) AS has_password,
                           (email_verified_at IS NOT NULL) AS verified
                    FROM users
                    WHERE email = ?::citext
                    """,
                    (rs, rowNum) -> new ExistingUser(
                            rs.getObject("id", UUID.class),
                            rs.getString("system_role"),
                            rs.getString("status"),
                            rs.getBoolean("has_password"),
                            rs.getBoolean("verified")
                    ),
                    normalizedEmail
            );
        } catch (EmptyResultDataAccessException ex) {
            return null;
        }
    }

    private ExistingUser lockUserByEmail(String normalizedEmail) {
        try {
            return jdbcTemplate.queryForObject(
                    """
                    SELECT id, system_role, status,
                           (password_hash IS NOT NULL) AS has_password,
                           (email_verified_at IS NOT NULL) AS verified
                    FROM users
                    WHERE email = ?::citext
                    FOR UPDATE
                    """,
                    (rs, rowNum) -> new ExistingUser(
                            rs.getObject("id", UUID.class),
                            rs.getString("system_role"),
                            rs.getString("status"),
                            rs.getBoolean("has_password"),
                            rs.getBoolean("verified")
                    ),
                    normalizedEmail
            );
        } catch (EmptyResultDataAccessException ex) {
            return null;
        }
    }

    private void setAuditActor(UUID actorId) {
        jdbcTemplate.queryForObject("SELECT set_config('devsphere.actor_id', ?, true)", String.class, actorId.toString());
    }

    private static String normalizeAndValidateEmail(String raw) {
        String normalized = raw.strip().toLowerCase(Locale.ROOT);
        int at = normalized.indexOf('@');
        if (normalized.isEmpty() || normalized.length() > MAX_EMAIL_LENGTH
                || at <= 0 || at != normalized.lastIndexOf('@') || at >= normalized.length() - 1
                || normalized.contains(" ")) {
            throw new IllegalStateException("BOOTSTRAP_ADMIN_EMAIL must be a valid email address.");
        }
        return normalized;
    }

    private static String validatePassword(String raw) {
        int codePoints = raw.codePointCount(0, raw.length());
        if (codePoints < 1 || codePoints > MAX_PASSWORD_LENGTH) {
            throw new IllegalStateException("BOOTSTRAP_ADMIN_PASSWORD must be between 1 and 128 characters.");
        }
        if (raw.strip().toLowerCase(Locale.ROOT).startsWith("replace-with-")) {
            throw new IllegalStateException("BOOTSTRAP_ADMIN_PASSWORD must not use a placeholder value.");
        }
        return raw;
    }

    private static String normalizeDisplayName(String raw, String fallbackEmail) {
        String clean = raw == null ? "" : raw.strip();
        if (clean.isEmpty()) {
            int at = fallbackEmail.indexOf('@');
            clean = at > 0 ? fallbackEmail.substring(0, at) : "System Admin";
        }
        return clean.length() <= MAX_DISPLAY_NAME_LENGTH ? clean : clean.substring(0, MAX_DISPLAY_NAME_LENGTH);
    }

    private record ExistingUser(
            UUID id,
            String systemRole,
            String status,
            boolean hasPassword,
            boolean verified
    ) {}
}
