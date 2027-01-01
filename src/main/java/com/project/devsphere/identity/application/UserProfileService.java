package com.project.devsphere.identity.application;

import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.domain.OAuthAccount;
import com.project.devsphere.identity.infrastructure.persistence.OAuthAccountRepository;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Self-service profile, session management, and OAuth unlink service for authenticated users.
 */
@Service
public class UserProfileService {

    private static final int MIN_DISPLAY_NAME_LENGTH = 1;
    private static final int MAX_DISPLAY_NAME_LENGTH = 120;
    private static final int MAX_AVATAR_KEY_LENGTH = 512;
    private static final long MAX_AVATAR_BYTES = 5L * 1024L * 1024L; // 5 MiB
    private static final Pattern SAFE_AVATAR_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9._/-]+$");

    private final AccessPolicy accessPolicy;
    private final OAuthAccountRepository oauthAccountRepository;
    private final SessionService sessionService;
    private final AuditLogService auditLogService;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;

    public UserProfileService(
            AccessPolicy accessPolicy,
            OAuthAccountRepository oauthAccountRepository,
            SessionService sessionService,
            AuditLogService auditLogService,
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate) {
        this.accessPolicy = Objects.requireNonNull(accessPolicy, "accessPolicy must not be null");
        this.oauthAccountRepository = Objects.requireNonNull(oauthAccountRepository, "oauthAccountRepository must not be null");
        this.sessionService = Objects.requireNonNull(sessionService, "sessionService must not be null");
        this.auditLogService = Objects.requireNonNull(auditLogService, "auditLogService must not be null");
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.transactionTemplate = Objects.requireNonNull(transactionTemplate, "transactionTemplate must not be null");
    }

    public record LinkedOAuthSummary(
            String provider,
            String providerLogin,
            Instant linkedAt) {
    }

    public record UserProfileResponse(
            UUID userId,
            String email,
            String displayName,
            String avatarKey,
            String systemRole,
            String status,
            Instant emailVerifiedAt,
            Long version,
            boolean hasPassword,
            List<LinkedOAuthSummary> oauthAccounts) {
    }

    public record UpdateProfileCommand(
            String displayName,
            String avatarKey,
            Boolean clearAvatar,
            Long expectedVersion) {
    }

    public record AvatarBinary(
            String contentType,
            byte[] data,
            Instant updatedAt) {
    }

    private record ProfileUserRow(
            UUID id,
            String email,
            String displayName,
            String avatarKey,
            String systemRole,
            String status,
            Instant emailVerifiedAt,
            long version,
            boolean hasPassword) {
    }

    @Transactional(readOnly = true)
    public UserProfileResponse getMyProfile(SessionService.Principal principal) {
        accessPolicy.requireAuthenticatedUser(principal);
        ProfileUserRow user = loadUser(principal.userId(), false);
        return toProfileResponse(user);
    }

    public UserProfileResponse updateMyProfile(SessionService.Principal principal, UpdateProfileCommand command) {
        accessPolicy.requireAuthenticatedUser(principal);
        if (command == null || command.expectedVersion() == null || command.expectedVersion() < 0) {
            throw OAuthException.validationFailed("expectedVersion is required and must be non-negative.");
        }

        boolean clearAvatar = Boolean.TRUE.equals(command.clearAvatar());
        boolean hasDisplayName = command.displayName() != null;
        boolean hasAvatarKey = command.avatarKey() != null;

        if (clearAvatar && hasAvatarKey && !command.avatarKey().isBlank()) {
            throw OAuthException.validationFailed("avatarKey cannot be provided when clearAvatar is true.");
        }
        if (!hasDisplayName && !hasAvatarKey && !clearAvatar) {
            throw OAuthException.validationFailed("At least one profile field must be provided.");
        }

        String sanitizedDisplayName = null;
        if (hasDisplayName) {
            sanitizedDisplayName = command.displayName().strip();
            int len = sanitizedDisplayName.length();
            int cpLen = sanitizedDisplayName.codePointCount(0, len);
            if (len < MIN_DISPLAY_NAME_LENGTH || len > MAX_DISPLAY_NAME_LENGTH || cpLen > MAX_DISPLAY_NAME_LENGTH) {
                throw OAuthException.validationFailed("displayName must be between 1 and 120 characters.");
            }
        }

        String sanitizedAvatarKey = null;
        if (hasAvatarKey && !clearAvatar) {
            sanitizedAvatarKey = validateAvatarKey(command.avatarKey());
        }

        final String nextDisplayNameInput = sanitizedDisplayName;
        final String nextAvatarKeyInput = sanitizedAvatarKey;

        return transactionTemplate.execute(status -> {
            ProfileUserRow current = loadUser(principal.userId(), true);
            if (!"ACTIVE".equalsIgnoreCase(current.status())) {
                throw OAuthException.accountLocked("User account is not active.");
            }
            if (!Objects.equals(current.version(), command.expectedVersion())) {
                throw OAuthException.versionConflict(
                        "Profile version conflict: expected " + command.expectedVersion() + " but found " + current.version());
            }

            String effectiveDisplayName = nextDisplayNameInput != null ? nextDisplayNameInput : current.displayName();
            String effectiveAvatarKey = clearAvatar
                    ? null
                    : (nextAvatarKeyInput != null ? nextAvatarKeyInput : current.avatarKey());

            setAuditActor(principal.userId());
            jdbcTemplate.update(
                    "UPDATE users SET display_name = ?, avatar_key = ? WHERE id = ?",
                    effectiveDisplayName,
                    effectiveAvatarKey,
                    principal.userId()
            );

            ProfileUserRow updated = loadUser(principal.userId(), false);
            return toProfileResponse(updated);
        });
    }

    @Transactional(readOnly = true)
    public List<SessionService.SessionSummary> listMySessions(SessionService.Principal principal) {
        accessPolicy.requireAuthenticatedUser(principal);
        return sessionService.list(principal);
    }

    public boolean revokeMySession(SessionService.Principal principal, UUID familyId) {
        accessPolicy.requireAuthenticatedUser(principal);
        return sessionService.revoke(principal, familyId);
    }

    public void unlinkGitHub(SessionService.Principal principal) {
        unlinkOAuthProvider(principal, OAuthAccount.Provider.GITHUB, "GITHUB_ACCOUNT_UNLINKED");
    }

    public UserProfileResponse uploadMyAvatar(SessionService.Principal principal, byte[] bytes) {
        accessPolicy.requireAuthenticatedUser(principal);
        if (bytes == null || bytes.length == 0) {
            throw OAuthException.validationFailed("Choose an image file to upload.");
        }
        if (bytes.length > MAX_AVATAR_BYTES) {
            throw OAuthException.validationFailed("Avatar image must be 5 MB or smaller.");
        }
        DetectedImage detected = detectRasterImage(bytes);
        if (detected == null) {
            throw OAuthException.validationFailed("Avatar must be a valid PNG, JPEG, WebP, or GIF image.");
        }
        String newAvatarKey = "avatars/" + principal.userId() + "/" + UUID.randomUUID() + detected.extension();

        return transactionTemplate.execute(status -> {
            ProfileUserRow current = loadUser(principal.userId(), true);
            if (!"ACTIVE".equalsIgnoreCase(current.status())) {
                throw OAuthException.accountLocked("User account is not active.");
            }
            setAuditActor(principal.userId());
            jdbcTemplate.update("""
                    INSERT INTO user_avatars (user_id, content_type, file_size, data, updated_at)
                    VALUES (?, ?, ?, ?, now())
                    ON CONFLICT (user_id) DO UPDATE
                    SET content_type = EXCLUDED.content_type,
                        file_size = EXCLUDED.file_size,
                        data = EXCLUDED.data,
                        updated_at = now()
                    """, principal.userId(), detected.contentType(), (long) bytes.length, bytes);
            jdbcTemplate.update(
                    "UPDATE users SET avatar_key = ? WHERE id = ?",
                    newAvatarKey,
                    principal.userId()
            );
            ProfileUserRow updated = loadUser(principal.userId(), false);
            return toProfileResponse(updated);
        });
    }

    public UserProfileResponse deleteMyAvatar(SessionService.Principal principal) {
        accessPolicy.requireAuthenticatedUser(principal);
        return transactionTemplate.execute(status -> {
            ProfileUserRow current = loadUser(principal.userId(), true);
            if (!"ACTIVE".equalsIgnoreCase(current.status())) {
                throw OAuthException.accountLocked("User account is not active.");
            }
            setAuditActor(principal.userId());
            jdbcTemplate.update("DELETE FROM user_avatars WHERE user_id = ?", principal.userId());
            jdbcTemplate.update("UPDATE users SET avatar_key = NULL WHERE id = ?", principal.userId());
            ProfileUserRow updated = loadUser(principal.userId(), false);
            return toProfileResponse(updated);
        });
    }

    @Transactional(readOnly = true)
    public Optional<AvatarBinary> getUserAvatar(SessionService.Principal principal, UUID targetUserId) {
        accessPolicy.requireAuthenticatedUser(principal);
        if (targetUserId == null) {
            return Optional.empty();
        }
        boolean isSelf = principal.userId().equals(targetUserId);
        boolean isAdmin = "ADMIN".equalsIgnoreCase(principal.systemRole());
        if (!isSelf && !isAdmin) {
            Boolean sharesWorkspace = jdbcTemplate.queryForObject("""
                    SELECT EXISTS (
                        SELECT 1
                        FROM workspace_members wm1
                        JOIN workspace_members wm2 ON wm1.workspace_id = wm2.workspace_id
                        WHERE wm1.user_id = ? AND wm2.user_id = ?
                          AND wm1.status = 'ACTIVE' AND wm2.status = 'ACTIVE'
                    )
                    """, Boolean.class, principal.userId(), targetUserId);
            if (!Boolean.TRUE.equals(sharesWorkspace)) {
                return Optional.empty();
            }
        }
        List<AvatarBinary> rows = jdbcTemplate.query("""
                SELECT content_type, data, updated_at
                FROM user_avatars
                WHERE user_id = ?
                """, (rs, rowNum) -> {
            Timestamp ts = rs.getTimestamp("updated_at");
            return new AvatarBinary(
                    rs.getString("content_type"),
                    rs.getBytes("data"),
                    ts != null ? ts.toInstant() : Instant.now()
            );
        }, targetUserId);
        return rows.stream().findFirst();
    }

    private record DetectedImage(String contentType, String extension) {}

    private static DetectedImage detectRasterImage(byte[] bytes) {
        if (bytes.length >= 8
                && (bytes[0] & 0xFF) == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) {
            return new DetectedImage("image/png", ".png");
        }
        if (bytes.length >= 3
                && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return new DetectedImage("image/jpeg", ".jpg");
        }
        if (bytes.length >= 6
                && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8'
                && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') {
            return new DetectedImage("image/gif", ".gif");
        }
        if (bytes.length >= 12
                && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') {
            return new DetectedImage("image/webp", ".webp");
        }
        return null;
    }

    private void unlinkOAuthProvider(
            SessionService.Principal principal,
            OAuthAccount.Provider provider,
            String auditAction) {
        accessPolicy.requireAuthenticatedUser(principal);

        transactionTemplate.executeWithoutResult(status -> {
            ProfileUserRow user = loadUser(principal.userId(), true);
            if (!"ACTIVE".equalsIgnoreCase(user.status())) {
                throw OAuthException.accountLocked("User account is not active.");
            }

            List<OAuthAccount> accounts = oauthAccountRepository.findAllByUserId(principal.userId());
            OAuthAccount target = accounts.stream()
                    .filter(account -> account.getProvider() == provider)
                    .findFirst()
                    .orElseThrow(() -> OAuthException.notFound(
                            "OAUTH_LINK_NOT_FOUND",
                            provider.name() + " account is not linked."
                    ));

            long remainingProviders = accounts.stream()
                    .filter(account -> account.getProvider() != provider)
                    .count();
            if (!user.hasPassword() && remainingProviders == 0) {
                throw OAuthException.lastAuthMethod(
                        "Cannot unlink the last authentication method on the account."
                );
            }

            setAuditActor(principal.userId());
            long deleted = oauthAccountRepository.deleteByUserIdAndProvider(principal.userId(), provider);
            oauthAccountRepository.flush();
            if (deleted <= 0) {
                throw OAuthException.notFound("OAUTH_LINK_NOT_FOUND", provider.name() + " account is not linked.");
            }

            auditLogService.record(
                    principal.userId(),
                    auditAction,
                    "OAUTH_ACCOUNT",
                    target.getId(),
                    Map.of(
                            "provider", provider.name(),
                            "providerSubject", target.getProviderSubject()
                    )
            );
        });
    }

    private UserProfileResponse toProfileResponse(ProfileUserRow user) {
        List<LinkedOAuthSummary> linked = oauthAccountRepository.findAllByUserId(user.id()).stream()
                .sorted(Comparator.comparing(OAuthAccount::getLinkedAt).thenComparing(a -> a.getProvider().name()))
                .map(account -> new LinkedOAuthSummary(
                        account.getProvider().name(),
                        account.getProviderLogin(),
                        account.getLinkedAt()
                ))
                .toList();

        return new UserProfileResponse(
                user.id(),
                user.email(),
                user.displayName(),
                user.avatarKey(),
                user.systemRole(),
                user.status(),
                user.emailVerifiedAt(),
                user.version(),
                user.hasPassword(),
                linked
        );
    }

    private ProfileUserRow loadUser(UUID userId, boolean forUpdate) {
        String sql = "SELECT id, email::text AS email, display_name, avatar_key, system_role, status, " +
                "email_verified_at, version, (password_hash IS NOT NULL) AS has_password " +
                "FROM users WHERE id = ?" + (forUpdate ? " FOR UPDATE" : "");
        try {
            ProfileUserRow row = jdbcTemplate.queryForObject(
                    sql,
                    (rs, rowNum) -> {
                        Timestamp verifiedTs = rs.getTimestamp("email_verified_at");
                        return new ProfileUserRow(
                                UUID.fromString(rs.getString("id")),
                                rs.getString("email"),
                                rs.getString("display_name"),
                                rs.getString("avatar_key"),
                                rs.getString("system_role"),
                                rs.getString("status"),
                                verifiedTs != null ? verifiedTs.toInstant() : null,
                                rs.getLong("version"),
                                rs.getBoolean("has_password")
                        );
                    },
                    userId
            );
            if (row == null) {
                throw OAuthException.notFound("USER_NOT_FOUND", "User was not found.");
            }
            return row;
        } catch (EmptyResultDataAccessException ex) {
            throw OAuthException.notFound("USER_NOT_FOUND", "User was not found.");
        }
    }

    private void setAuditActor(UUID actorId) {
        if (actorId != null) {
            jdbcTemplate.queryForObject("SELECT set_config('devsphere.actor_id', ?, true)", String.class, actorId.toString());
        }
    }

    static String validateAvatarKey(String rawAvatarKey) {
        if (rawAvatarKey == null || rawAvatarKey.isBlank()) {
            throw OAuthException.validationFailed("avatarKey must not be blank.");
        }
        String key = rawAvatarKey.strip();
        if (key.length() > MAX_AVATAR_KEY_LENGTH) {
            throw OAuthException.validationFailed("avatarKey exceeds " + MAX_AVATAR_KEY_LENGTH + " characters.");
        }
        if (key.startsWith("/") || key.endsWith("/") || key.contains("..") || key.contains("//")) {
            throw OAuthException.validationFailed("avatarKey must be a safe relative object key without '..' or leading '/'.");
        }
        if (!SAFE_AVATAR_KEY_PATTERN.matcher(key).matches()) {
            throw OAuthException.validationFailed("avatarKey contains disallowed characters.");
        }
        for (String segment : key.split("/", -1)) {
            if (".".equals(segment) || "..".equals(segment) || segment.isEmpty()) {
                throw OAuthException.validationFailed("avatarKey contains an invalid path segment.");
            }
        }
        return key;
    }
}
