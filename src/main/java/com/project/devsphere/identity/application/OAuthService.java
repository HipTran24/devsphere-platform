package com.project.devsphere.identity.application;

import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.domain.OAuthAccount;
import com.project.devsphere.identity.infrastructure.oauth.OAuthProperties;
import com.project.devsphere.identity.infrastructure.oauth.OAuthProviderClient;
import com.project.devsphere.identity.infrastructure.oauth.OAuthStateStore;
import com.project.devsphere.identity.infrastructure.persistence.OAuthAccountRepository;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Orchestrates OAuth2 PKCE login (Google) and GitHub identity linkage.
 *
 * <p>All outbound HTTP token/profile exchanges run strictly outside database write transactions.</p>
 */
@Service
public class OAuthService {

    private static final int MAX_DISPLAY_NAME_LENGTH = 120;
    private static final int MAX_EMAIL_LENGTH = 320;
    private static final int MAX_PROVIDER_SUBJECT_LENGTH = 200;
    private static final int MAX_PROVIDER_LOGIN_LENGTH = 160;

    private final OAuthProperties properties;
    private final OAuthProviderClient providerClient;
    private final OAuthStateStore stateStore;
    private final OAuthAccountRepository oauthAccountRepository;
    private final SessionService sessionService;
    private final AccessPolicy accessPolicy;
    private final AuditLogService auditLogService;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;

    public OAuthService(
            OAuthProperties properties,
            OAuthProviderClient providerClient,
            OAuthStateStore stateStore,
            OAuthAccountRepository oauthAccountRepository,
            SessionService sessionService,
            AccessPolicy accessPolicy,
            AuditLogService auditLogService,
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.providerClient = Objects.requireNonNull(providerClient, "providerClient must not be null");
        this.stateStore = Objects.requireNonNull(stateStore, "stateStore must not be null");
        this.oauthAccountRepository = Objects.requireNonNull(oauthAccountRepository, "oauthAccountRepository must not be null");
        this.sessionService = Objects.requireNonNull(sessionService, "sessionService must not be null");
        this.accessPolicy = Objects.requireNonNull(accessPolicy, "accessPolicy must not be null");
        this.auditLogService = Objects.requireNonNull(auditLogService, "auditLogService must not be null");
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.transactionTemplate = Objects.requireNonNull(transactionTemplate, "transactionTemplate must not be null");
    }

    public record OAuthStartResult(
            String provider,
            String authorizationUrl,
            String state,
            long expiresInSeconds) {

        @Override
        public String toString() {
            return "OAuthStartResult[provider=" + provider + ", state=[REDACTED], expiresInSeconds=" + expiresInSeconds + "]";
        }
    }

    public record AuthenticatedUserSummary(
            UUID userId,
            String email,
            String displayName,
            String systemRole) {
    }

    public record GoogleLoginResult(
            String accessToken,
            Instant expiresAt,
            String refreshToken,
            Instant refreshExpiresAt,
            boolean newAccount,
            AuthenticatedUserSummary user) {

        @Override
        public String toString() {
            return "GoogleLoginResult[accessToken=[REDACTED], refreshToken=[REDACTED], expiresAt=" + expiresAt
                    + ", newAccount=" + newAccount + ", user=" + user + "]";
        }
    }

    public record GitHubLinkResult(
            String githubLogin,
            String providerSubject,
            boolean linked,
            Instant linkedAt) {
    }

    private record UserRow(
            UUID id,
            String email,
            String displayName,
            String systemRole,
            String status) {
    }

    private record ResolvedGoogleUser(
            UUID userId,
            String email,
            String displayName,
            String systemRole,
            boolean newAccount) {
    }

    public OAuthStartResult startGoogleLogin() {
        OAuthProperties.Google google = properties.getGoogle();
        if (!google.isConfigured()) {
            throw OAuthException.notConfigured("Google OAuth is not configured.");
        }
        URI authUri = providerClient.validateEndpointUri(google.getAuthUrl(), "Google authUrl");
        OAuthStateStore.IssuedState issued = stateStore.issue(OAuthStateStore.Purpose.GOOGLE_LOGIN, null);

        String authorizationUrl = UriComponentsBuilder.fromUri(authUri)
                .queryParam("client_id", google.getClientId())
                .queryParam("redirect_uri", google.getRedirectUri())
                .queryParam("response_type", "code")
                .queryParam("scope", "openid email profile")
                .queryParam("state", issued.state())
                .queryParam("code_challenge", issued.codeChallenge())
                .queryParam("code_challenge_method", "S256")
                .encode(StandardCharsets.UTF_8)
                .toUriString();

        return new OAuthStartResult("GOOGLE", authorizationUrl, issued.state(), issued.expiresInSeconds());
    }

    public GoogleLoginResult completeGoogleCallback(String code, String state, SessionService.Persistence persistence) {
        if (state == null || state.isBlank()) {
            throw OAuthException.stateInvalid("OAuth state is missing or invalid.");
        }
        OAuthStateStore.StatePayload statePayload = stateStore.consume(state, OAuthStateStore.Purpose.GOOGLE_LOGIN)
                .orElseThrow(() -> OAuthException.stateInvalid("OAuth state is invalid, expired, or already used."));

        if (code == null || code.isBlank()) {
            throw OAuthException.validationFailed("Authorization code is required.");
        }

        // External OAuth HTTP calls happen outside any DB transaction.
        String providerAccessToken = providerClient.exchangeGoogleCode(code.strip(), statePayload.codeVerifier());
        OAuthProviderClient.GoogleUserInfo userInfo = providerClient.fetchGoogleUserInfo(providerAccessToken);

        if (!userInfo.emailVerified()) {
            throw OAuthException.emailUnverified("Google account email address is not verified.");
        }

        String normalizedEmail = normalizeEmail(userInfo.email());
        String subject = requireBoundedSubject(userInfo.sub(), "Google");
        String displayName = sanitizeDisplayName(userInfo.name(), normalizedEmail);
        String providerLogin = truncate(normalizedEmail, MAX_PROVIDER_LOGIN_LENGTH);

        ResolvedGoogleUser resolved;
        try {
            resolved = transactionTemplate.execute(status ->
                    resolveOrProvisionGoogleUser(subject, normalizedEmail, displayName, providerLogin));
        } catch (DuplicateKeyException ex) {
            throw OAuthException.accountConflict("Google account conflicts with an existing account.");
        }

        if (resolved == null) {
            throw OAuthException.providerError("Failed to resolve authenticated Google user.");
        }

        SessionService.Attempt attempt = sessionService.issueExternalSession(resolved.userId(), persistence);
        switch (attempt.outcome()) {
            case SUCCESS -> {
            }
            case ACCOUNT_LOCKED -> throw OAuthException.accountLocked("Account is temporarily locked.");
            case EMAIL_UNVERIFIED -> throw OAuthException.emailUnverified("Email address is not verified.");
            default -> throw OAuthException.providerError("Failed to issue session for OAuth user.");
        }

        auditLogService.record(
                resolved.userId(),
                "OAUTH_GOOGLE_LOGIN",
                "USER",
                resolved.userId(),
                Map.of("provider", "GOOGLE", "newAccount", resolved.newAccount())
        );

        return new GoogleLoginResult(
                attempt.access().value(),
                attempt.access().expiresAt(),
                attempt.refresh(),
                attempt.refreshExpiresAt(),
                resolved.newAccount(),
                new AuthenticatedUserSummary(
                        resolved.userId(),
                        resolved.email(),
                        resolved.displayName(),
                        resolved.systemRole()
                )
        );
    }

    public OAuthStartResult startGitHubLink(SessionService.Principal principal) {
        accessPolicy.requireAuthenticatedUser(principal);
        OAuthProperties.GitHub github = properties.getGithub();
        if (!github.isConfigured()) {
            throw OAuthException.notConfigured("GitHub OAuth is not configured.");
        }
        URI authUri = providerClient.validateEndpointUri(github.getAuthUrl(), "GitHub authUrl");
        OAuthStateStore.IssuedState issued = stateStore.issue(OAuthStateStore.Purpose.GITHUB_LINK,
                principal.userId(), principal.sessionId());

        String authorizationUrl = UriComponentsBuilder.fromUri(authUri)
                .queryParam("client_id", github.getClientId())
                .queryParam("redirect_uri", github.getRedirectUri())
                .queryParam("scope", "read:user")
                .queryParam("state", issued.state())
                .queryParam("code_challenge", issued.codeChallenge())
                .queryParam("code_challenge_method", "S256")
                .encode(StandardCharsets.UTF_8)
                .toUriString();

        return new OAuthStartResult("GITHUB", authorizationUrl, issued.state(), issued.expiresInSeconds());
    }

    public GitHubLinkResult completeGitHubCallback(String code, String state) {
        if (state == null || state.isBlank()) {
            throw OAuthException.stateInvalid("OAuth state is missing or invalid.");
        }
        OAuthStateStore.StatePayload statePayload = stateStore.consume(state, OAuthStateStore.Purpose.GITHUB_LINK)
                .orElseThrow(() -> OAuthException.stateInvalid("OAuth state is invalid, expired, or already used."));

        UUID actorUserId = statePayload.actorUserId();
        if (actorUserId == null) {
            throw OAuthException.stateInvalid("OAuth state is not bound to an authenticated user.");
        }
        if (code == null || code.isBlank()) {
            throw OAuthException.validationFailed("Authorization code is required.");
        }

        // External OAuth HTTP calls happen outside any DB transaction.
        String providerAccessToken = providerClient.exchangeGitHubCode(code.strip(), statePayload.codeVerifier());
        OAuthProviderClient.GitHubUserInfo ghUser = providerClient.fetchGitHubUserInfo(providerAccessToken);

        String subject = requireBoundedSubject(ghUser.id(), "GitHub");
        String login = ghUser.login().strip();
        if (login.isEmpty() || login.length() > MAX_PROVIDER_LOGIN_LENGTH) {
            throw OAuthException.providerError("GitHub login is missing or exceeds maximum length.");
        }

        try {
            return transactionTemplate.execute(status -> linkGitHubAccount(actorUserId, statePayload.sessionId(), subject, login));
        } catch (DuplicateKeyException ex) {
            throw OAuthException.accountConflict("This GitHub account is already linked to another user.");
        }
    }

    private ResolvedGoogleUser resolveOrProvisionGoogleUser(
            String subject,
            String normalizedEmail,
            String displayName,
            String providerLogin) {

        Optional<OAuthAccount> existingSubjectLink = oauthAccountRepository
                .findByProviderAndProviderSubject(OAuthAccount.Provider.GOOGLE, subject);

        if (existingSubjectLink.isPresent()) {
            UUID linkedUserId = existingSubjectLink.get().getUserId();
            UserRow user = lockUserById(linkedUserId)
                    .orElseThrow(() -> OAuthException.accountConflict("Linked user account no longer exists."));
            assertActiveOrActivatePending(user, true);
            return new ResolvedGoogleUser(user.id(), user.email(), user.displayName(), user.systemRole(), false);
        }

        Optional<UserRow> existingByEmail = lockUserByEmail(normalizedEmail);
        if (existingByEmail.isPresent()) {
            UserRow user = existingByEmail.get();
            assertActiveOrActivatePending(user, false);

            Optional<OAuthAccount> userGoogleAccount = oauthAccountRepository
                    .findByUserIdAndProvider(user.id(), OAuthAccount.Provider.GOOGLE);
            if (userGoogleAccount.isPresent()) {
                throw OAuthException.accountConflict("Account is already linked to a different Google identity.");
            }

            Instant now = databaseNow();
            setAuditActor(user.id());
            if ("PENDING".equalsIgnoreCase(user.status())) {
                jdbcTemplate.update(
                        "UPDATE users SET status = 'ACTIVE', email_verified_at = COALESCE(email_verified_at, ?), password_hash = NULL WHERE id = ?",
                        now.atOffset(ZoneOffset.UTC),
                        user.id()
                );
            }

            OAuthAccount link = new OAuthAccount();
            link.setUserId(user.id());
            link.setProvider(OAuthAccount.Provider.GOOGLE);
            link.setProviderSubject(subject);
            link.setProviderLogin(providerLogin);
            link.setLinkedAt(now);
            oauthAccountRepository.save(link);
            oauthAccountRepository.flush();

            return new ResolvedGoogleUser(user.id(), user.email(), user.displayName(), user.systemRole(), false);
        }

        UUID newUserId = UUID.randomUUID();
        Instant now = databaseNow();
        OffsetDateTime nowOdt = now.atOffset(ZoneOffset.UTC);
        setAuditActor(newUserId);

        jdbcTemplate.update(
                "INSERT INTO users (id, email, password_hash, display_name, system_role, status, email_verified_at, created_at, updated_at, version) " +
                        "VALUES (?, ?::citext, NULL, ?, 'USER', 'ACTIVE', ?, ?, ?, 0)",
                newUserId,
                normalizedEmail,
                displayName,
                nowOdt,
                nowOdt,
                nowOdt
        );

        OAuthAccount link = new OAuthAccount();
        link.setUserId(newUserId);
        link.setProvider(OAuthAccount.Provider.GOOGLE);
        link.setProviderSubject(subject);
        link.setProviderLogin(providerLogin);
        link.setLinkedAt(now);
        oauthAccountRepository.save(link);
        oauthAccountRepository.flush();

        return new ResolvedGoogleUser(newUserId, normalizedEmail, displayName, "USER", true);
    }

    private GitHubLinkResult linkGitHubAccount(UUID actorUserId, UUID sessionId, String subject, String login) {
        UserRow user = lockUserById(actorUserId)
                .orElseThrow(() -> OAuthException.stateInvalid("Authenticated user account was not found."));
        if ("LOCKED".equalsIgnoreCase(user.status())) {
            throw OAuthException.accountLocked("Account is temporarily locked.");
        }
        if (!"ACTIVE".equalsIgnoreCase(user.status())) {
            throw OAuthException.emailUnverified("Account must be active before linking GitHub.");
        }

        // The browser may have rotated its refresh cookie during the provider round trip.
        // Only a live successor in the initiating family is valid. Logout, reset and revocation
        // serialize on the same user lock, so a different sign-in cannot revive a pending link.
        Boolean active = jdbcTemplate.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM auth_sessions original
                    JOIN auth_sessions current_session
                      ON current_session.user_id = original.user_id
                     AND current_session.session_family_id = original.session_family_id
                    WHERE original.id = ? AND original.user_id = ?
                      AND current_session.revoked_at IS NULL
                      AND current_session.expires_at > clock_timestamp()
                )
                """, Boolean.class, sessionId, actorUserId);
        if (!Boolean.TRUE.equals(active)) {
            throw OAuthException.stateInvalid("The session that started GitHub linking is no longer active.");
        }

        Optional<OAuthAccount> existingSubjectLink = oauthAccountRepository
                .findByProviderAndProviderSubject(OAuthAccount.Provider.GITHUB, subject);
        if (existingSubjectLink.isPresent() && !actorUserId.equals(existingSubjectLink.get().getUserId())) {
            throw OAuthException.accountConflict("This GitHub account is already linked to another user.");
        }

        Instant now = databaseNow();
        setAuditActor(actorUserId);

        OAuthAccount account = oauthAccountRepository
                .findByUserIdAndProvider(actorUserId, OAuthAccount.Provider.GITHUB)
                .orElseGet(() -> {
                    OAuthAccount created = new OAuthAccount();
                    created.setUserId(actorUserId);
                    created.setProvider(OAuthAccount.Provider.GITHUB);
                    return created;
                });

        account.setProviderSubject(subject);
        account.setProviderLogin(login);
        account.setLinkedAt(now);
        OAuthAccount saved = oauthAccountRepository.save(account);
        oauthAccountRepository.flush();

        auditLogService.record(
                actorUserId,
                "GITHUB_ACCOUNT_LINKED",
                "OAUTH_ACCOUNT",
                saved.getId(),
                Map.of(
                        "provider", "GITHUB",
                        "providerSubject", subject,
                        "githubLogin", login
                )
        );

        return new GitHubLinkResult(login, subject, true, saved.getLinkedAt());
    }

    private void assertActiveOrActivatePending(UserRow user, boolean requireAlreadyActive) {
        if ("LOCKED".equalsIgnoreCase(user.status())) {
            throw OAuthException.accountLocked("Account is temporarily locked.");
        }
        if (requireAlreadyActive && !"ACTIVE".equalsIgnoreCase(user.status())) {
            throw OAuthException.emailUnverified("Account is not active.");
        }
        if (!"ACTIVE".equalsIgnoreCase(user.status()) && !"PENDING".equalsIgnoreCase(user.status())) {
            throw OAuthException.accountConflict("Account status does not permit OAuth sign-in.");
        }
    }

    private Optional<UserRow> lockUserById(UUID userId) {
        try {
            UserRow row = jdbcTemplate.queryForObject(
                    "SELECT id, email::text AS email, display_name, system_role, status FROM users WHERE id = ? FOR UPDATE",
                    (rs, rowNum) -> new UserRow(
                            UUID.fromString(rs.getString("id")),
                            rs.getString("email"),
                            rs.getString("display_name"),
                            rs.getString("system_role"),
                            rs.getString("status")
                    ),
                    userId
            );
            return Optional.ofNullable(row);
        } catch (EmptyResultDataAccessException ex) {
            return Optional.empty();
        }
    }

    private Optional<UserRow> lockUserByEmail(String normalizedEmail) {
        try {
            UserRow row = jdbcTemplate.queryForObject(
                    "SELECT id, email::text AS email, display_name, system_role, status FROM users WHERE email = ?::citext FOR UPDATE",
                    (rs, rowNum) -> new UserRow(
                            UUID.fromString(rs.getString("id")),
                            rs.getString("email"),
                            rs.getString("display_name"),
                            rs.getString("system_role"),
                            rs.getString("status")
                    ),
                    normalizedEmail
            );
            return Optional.ofNullable(row);
        } catch (EmptyResultDataAccessException ex) {
            return Optional.empty();
        }
    }

    private void setAuditActor(UUID actorId) {
        if (actorId != null) {
            jdbcTemplate.queryForObject("SELECT set_config('devsphere.actor_id', ?, true)", String.class, actorId.toString());
        }
    }

    private Instant databaseNow() {
        return jdbcTemplate.queryForObject("SELECT clock_timestamp()", OffsetDateTime.class).toInstant();
    }

    private static String normalizeEmail(String email) {
        String normalized = email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
        int at = normalized.indexOf('@');
        if (normalized.isEmpty() || normalized.length() > MAX_EMAIL_LENGTH || at <= 0) {
            throw OAuthException.providerError("Provider returned an invalid email address.");
        }
        return normalized;
    }

    private static String requireBoundedSubject(String subject, String providerName) {
        if (subject == null || subject.isBlank()) {
            throw OAuthException.providerError(providerName + " user subject is missing.");
        }
        String trimmed = subject.strip();
        if (trimmed.length() > MAX_PROVIDER_SUBJECT_LENGTH) {
            throw OAuthException.providerError(providerName + " user subject exceeds maximum length.");
        }
        return trimmed;
    }

    private static String sanitizeDisplayName(String candidateName, String normalizedEmail) {
        String source = candidateName != null && !candidateName.isBlank() ? candidateName.strip() : "";
        if (source.isEmpty()) {
            int at = normalizedEmail.indexOf('@');
            source = at > 0 ? normalizedEmail.substring(0, at) : "User";
        }
        source = source.strip();
        if (source.isEmpty()) {
            source = "User";
        }
        return truncate(source, MAX_DISPLAY_NAME_LENGTH);
    }

    private static String truncate(String value, int maxLength) {
        if (value == null || value.length() <= maxLength) {
            return value;
        }
        return value.substring(0, maxLength);
    }
}
