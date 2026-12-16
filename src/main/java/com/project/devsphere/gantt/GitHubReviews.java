package com.project.devsphere.gantt;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

@Component
@Profile("gantt")
class GitHubReviews {
    record Review(long id, String login, String sha, String decision, boolean dismissed, boolean outdated,
                  boolean counted, String eligibility, String submittedAt, String note) {}
    record Summary(String headSha, String status, long approvals, long changesRequested, List<Review> reviews) {}
    record Candidate(String login, long id) {}
    private record Entry(long id, long reviewer, String login, String type, String sha, String decision, String note,
                         boolean dismissed, OffsetDateTime submitted, String subject, String role) {}

    private final JdbcTemplate db;
    private final GitHubInstallation installation;

    GitHubReviews(JdbcTemplate db, GitHubInstallation installation) {
        this.db = db;
        this.installation = installation;
    }

    List<Candidate> candidates(String project, long number) {
        return db.query("""
                select links.github_login, links.github_user_id from github_identity_links links
                join gantt_members members on members.subject = links.subject
                join github_pr_authors author on author.project_id = members.project_id and author.pull_number = ?
                where members.project_id = ? and members.role = 'DEVELOPER' and members.active = true
                    and links.github_user_id <> author.github_user_id order by links.github_login
                """, (row, index) -> new Candidate(row.getString(1), row.getLong(2)), number, project);
    }

    void rememberAuthor(String project, JsonNode pull) {
        long number = pull.path("number").asLong();
        long author = pull.path("user").path("id").asLong();
        if (number < 1 || author < 1) return;
        db.update("""
                insert into github_pr_authors (project_id, pull_number, github_user_id)
                select ?, ?, ? where not exists (select 1 from github_pr_authors where project_id = ? and pull_number = ?)
                """, project, number, author, project, number);
    }

    void receive(String project, JsonNode payload) {
        String action = payload.path("action").asText();
        if (!List.of("submitted", "edited", "dismissed").contains(action)) return;
        var node = payload.path("review");
        long number = payload.path("pull_request").path("number").asLong();
        long id = node.path("id").asLong();
        long reviewer = node.path("user").path("id").asLong();
        if (number < 1 || id < 1 || reviewer < 1) return;
        String decision = node.path("state").asText().toUpperCase(Locale.ROOT);
        boolean dismissed = action.equals("dismissed") || decision.equals("DISMISSED");
        if (!dismissed && !List.of("APPROVED", "CHANGES_REQUESTED", "COMMENTED").contains(decision)) return;
        String sha = node.path("commit_id").asText();
        String verifiedSha = sha.matches("[0-9a-f]{40}") && !sha.equals("0".repeat(40)) ? sha : null;
        String note = clean(node.path("body").asText(""), 4000);
        var old = db.query("""
                select dismissed, reviewer_id, review_note from github_pr_reviews where project_id = ? and pull_number = ? and review_id = ?
                """, (row, index) -> new Existing(row.getBoolean(1), row.getLong(2), row.getString(3)), project, number, id).stream().findFirst().orElse(null);
        if (old == null) {
            db.update("""
                    insert into github_pr_reviews (project_id, pull_number, review_id, reviewer_id, reviewer_login, reviewer_type,
                    head_sha, decision, review_note, dismissed, submitted_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, project, number, id, reviewer, clean(node.path("user").path("login").asText(), 80),
                    clean(node.path("user").path("type").asText(), 20), verifiedSha, dismissed ? "DISMISSED" : decision, note,
                    dismissed, submitted(node.path("submitted_at").asText()));
            return;
        }
        if (old.reviewer() != reviewer) return;
        if (dismissed || old.dismissed()) {
            db.update("""
                    update github_pr_reviews set dismissed = true, head_sha = coalesce(head_sha, ?),
                    decision = case when decision = 'DISMISSED' and ? <> '' then ? else decision end
                    where project_id = ? and pull_number = ? and review_id = ?
                    """, verifiedSha, dismissed ? "" : decision, decision, project, number, id);
            return;
        }
        if (action.equals("edited") && payload.path("changes").path("body").path("from").asText("").equals(old.note())) {
            db.update("update github_pr_reviews set review_note = ? where project_id = ? and pull_number = ? and review_id = ?",
                    note, project, number, id);
        }
    }

    private record Existing(boolean dismissed, long reviewer, String note) {}

    Summary summary(String project, ProjectGitHubStore.Repository repository, ProjectGitHubStore.Activity pull) {
        long number = pull.number();
        Long author = db.queryForList("select github_user_id from github_pr_authors where project_id = ? and pull_number = ?",
                Long.class, project, number).stream().findFirst().orElse(null);
        List<Entry> entries = db.query("""
                select r.review_id, r.reviewer_id, r.reviewer_login, r.reviewer_type, r.head_sha, r.decision, r.review_note,
                       r.dismissed, r.submitted_at, l.subject, m.role
                from github_pr_reviews r left join github_identity_links l on l.github_user_id = r.reviewer_id
                left join gantt_members m on m.subject = l.subject and m.project_id = r.project_id and m.active = true
                where r.project_id = ? and r.pull_number = ? order by r.submitted_at desc, r.review_id desc
                """, (row, index) -> new Entry(row.getLong(1), row.getLong(2), row.getString(3), row.getString(4), row.getString(5),
                row.getString(6), row.getString(7), row.getBoolean(8), row.getObject(9, OffsetDateTime.class), row.getString(10), row.getString(11)),
                project, number);
        var latest = new LinkedHashMap<Long, Entry>();
        for (Entry entry : entries) {
            if (pull.sha().equals(entry.sha()) && !entry.decision().equals("COMMENTED")) latest.putIfAbsent(entry.reviewer(), entry);
        }
        var candidates = new LinkedHashMap<Long, String>();
        for (Entry entry : latest.values()) {
            if (baseEligibility(entry, author, pull.sha()) == null) candidates.put(entry.reviewer(), entry.login());
        }
        var permissions = installation.reviewerPermissions(project, repository, candidates);
        var reviews = entries.stream().map(entry -> {
            String eligibility = baseEligibility(entry, author, pull.sha());
            if (eligibility == null && latest.get(entry.reviewer()) != entry) eligibility = "superseded";
            if (eligibility == null) {
                eligibility = switch (permissions.getOrDefault(entry.reviewer(), GitHubInstallation.ReviewPermission.UNAVAILABLE)) {
                    case ALLOWED -> "eligible";
                    case INSUFFICIENT -> "insufficient_permission";
                    case UNAVAILABLE -> "permission_unverified";
                };
            }
            return new Review(entry.id(), entry.login(), entry.sha(), entry.decision(), entry.dismissed(),
                    entry.sha() != null && !pull.sha().equals(entry.sha()), eligibility.equals("eligible"), eligibility,
                    entry.submitted().toInstant().toString(), entry.note());
        }).toList();
        long approvals = reviews.stream().filter(review -> review.counted() && review.decision().equals("APPROVED")).count();
        long changes = reviews.stream().filter(review -> review.counted() && review.decision().equals("CHANGES_REQUESTED")).count();
        boolean uncertain = reviews.stream().anyMatch(review -> review.eligibility().equals("permission_unverified")
                && (approvals == 0 || review.decision().equals("CHANGES_REQUESTED")));
        return new Summary(pull.sha(), changes > 0 ? "changes_requested" : uncertain ? "verification_unavailable"
                : approvals > 0 ? "approved" : "needs_review", approvals, changes, reviews);
    }

    private String baseEligibility(Entry entry, Long author, String sha) {
        if (entry.dismissed()) return "dismissed";
        if (entry.sha() == null) return "missing_sha";
        if (!sha.equals(entry.sha())) return "outdated";
        if (entry.decision().equals("COMMENTED")) return "comment_only";
        if (author == null) return "author_unverified";
        if (entry.reviewer() == author) return "self_review";
        if (!"User".equals(entry.type())) return "not_human";
        if (entry.subject() == null) return "unlinked_account";
        if (!"DEVELOPER".equals(entry.role())) return "not_active_developer";
        return null;
    }

    private static OffsetDateTime submitted(String value) {
        try { return OffsetDateTime.ofInstant(Instant.parse(value), ZoneOffset.UTC); }
        catch (DateTimeParseException ignored) { return OffsetDateTime.ofInstant(Instant.EPOCH, ZoneOffset.UTC); }
    }

    private static String clean(String value, int length) { return value.length() <= length ? value : value.substring(0, length); }
}
