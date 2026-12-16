package com.project.devsphere.gantt;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
@Profile("gantt")
class GitHubIdentity {
    record Account(boolean configured, String login) {}
    record Link(String url) {}
    private final JdbcTemplate db;
    private final GitHubUserOAuth oauth;
    private final SecureRandom random = new SecureRandom();
    private final Base64.Encoder base64 = Base64.getUrlEncoder().withoutPadding();

    GitHubIdentity(JdbcTemplate db, GitHubUserOAuth oauth) {
        this.db = db;
        this.oauth = oauth;
    }

    Account account(String subject) {
        return new Account(oauth.configured(), db.queryForList("select github_login from github_identity_links where subject = ?",
                String.class, subject).stream().findFirst().orElse(null));
    }

    Link start(String project, String subject) {
        requireOAuth();
        if (!project.matches("[A-Za-z0-9_-]{1,120}")) throw invalid();
        String state = project + "." + nonce();
        String verifier = nonce();
        db.update("delete from github_identity_states where expires_at <= current_timestamp");
        db.update("insert into github_identity_states values (?, ?, ?, ?, ?)", hash(state), project, subject,
                verifier, OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(10));
        return new Link(oauth.authorize(state, base64.encodeToString(digest(verifier))));
    }

    Account complete(String project, String subject, String state, String code) {
        requireOAuth();
        if (state == null || !state.matches("[A-Za-z0-9_-]{1,120}\\.[A-Za-z0-9_-]{43}") || !state.startsWith(project + ".")
                || code == null || !code.matches("[A-Za-z0-9_-]{1,256}")) throw invalid();
        String hash = hash(state);
        var verifier = db.queryForList("""
                select verifier from github_identity_states where state_hash = ? and project_id = ? and subject = ?
                and expires_at > current_timestamp
                """, String.class, hash, project, subject).stream().findFirst().orElseThrow(this::invalid);
        if (db.update("delete from github_identity_states where state_hash = ? and subject = ? and expires_at > current_timestamp", hash, subject) != 1) throw invalid();
        var user = oauth.identify(code, verifier);
        if (db.update("update github_identity_links set github_login = ? where subject = ? and github_user_id = ?", user.login(), subject, user.id()) == 0) {
            try { db.update("insert into github_identity_links values (?, ?, ?)", subject, user.id(), user.login()); }
            catch (DuplicateKeyException failure) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "An account is already linked. Disconnect your existing link to change accounts.");
            }
        }
        return account(subject);
    }

    Account unlink(String subject) {
        db.update("delete from github_identity_states where subject = ?", subject);
        db.update("delete from github_identity_links where subject = ?", subject);
        return account(subject);
    }

    private void requireOAuth() {
        if (!oauth.configured()) throw new ResponseStatusException(HttpStatus.CONFLICT, "GitHub account linking is not configured.");
    }

    private String nonce() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return base64.encodeToString(bytes);
    }

    private static byte[] digest(String value) {
        try { return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)); }
        catch (NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    private static String hash(String value) { return HexFormat.of().formatHex(digest(value)); }

    private ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "The GitHub account link expired or belongs to another session.");
    }
}
