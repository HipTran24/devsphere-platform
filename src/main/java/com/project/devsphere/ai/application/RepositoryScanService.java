package com.project.devsphere.ai.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.gitintegration.infrastructure.GitHubRestClient.SourceRevision;
import com.project.devsphere.identity.application.SessionService.Principal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.UUID;

import static com.project.devsphere.ai.application.ProjectAiAccess.Capability.REPOSITORY_CONTEXT;

@Service
public class RepositoryScanService {
    public record Head(String branch, String commit, boolean primary, Integer indexedFiles, Integer omittedFiles,
                       Integer lines, Integer symbols, Integer links, boolean truncated, String error) {}
    public record Status(String state, boolean automatic, OffsetDateTime finishedAt, String error, List<Head> branches) {}
    public record Link(String file, int line, String symbol, String target, int declaration) {}
    public record Details(String commit, Map<String, Object> inventory, List<Link> references) {}
    record Job(UUID project, UUID workspace, UUID repo, UUID grant, UUID run, Principal actor) {}
    private record Scan(UUID grant, String state, boolean automatic, OffsetDateTime finished, String error) {}

    private final JdbcTemplate jdbc;
    private final ProjectAiContext context;
    private final ProjectAiAccess access;
    private final RepositoryAiSource source;
    private final AiSecretCipher cipher;
    private final ObjectMapper json = new ObjectMapper();

    public RepositoryScanService(JdbcTemplate jdbc, ProjectAiContext context, ProjectAiAccess access,
                                 RepositoryAiSource source, AiSecretCipher cipher) {
        this.jdbc = jdbc;
        this.context = context;
        this.access = access;
        this.source = source;
        this.cipher = cipher;
    }

    @Transactional
    public void start(Principal actor, UUID workspace, UUID project, boolean automatic) {
        context.requireProjectCreator(actor, workspace, project);
        access.check(actor, workspace, project, REPOSITORY_CONTEXT);
        var repo = source.select(workspace, project);
        UUID grant = access.begin(actor, workspace, project, REPOSITORY_CONTEXT);
        if (automatic && grant != null && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT one_run FROM project_ai_access WHERE id=?", Boolean.class, grant))) {
            throw AiException.conflict("SOURCE_TIMED_ACCESS", "Auto-refresh needs time-limited access.");
        }
        int count = jdbc.update("""
                INSERT INTO ai_source_scans(project_id,workspace_id,repository_id,requested_by,session_id,grant_id,automatic,state,due_at)
                VALUES (?,?,?,?,?,?,?,'QUEUED',now())
                ON CONFLICT (project_id) DO UPDATE SET requested_by=excluded.requested_by,session_id=excluded.session_id,
                    grant_id=excluded.grant_id,automatic=excluded.automatic,run_id=gen_random_uuid(),state='QUEUED',
                    due_at=now(),finished_at=NULL,error_code=NULL,lease_until=NULL
                WHERE ai_source_scans.repository_id=excluded.repository_id AND ai_source_scans.state NOT IN ('QUEUED','RUNNING')
                """, project, workspace, repo.id(), actor.userId(), actor.sessionId(), grant, automatic);
        if (count != 1) throw AiException.conflict("SOURCE_BUSY", "A scan is already running.");
        // Retain immutable graphs for reuse, but do not show heads from an old permission or a previous scan.
        jdbc.update("DELETE FROM ai_source_heads WHERE repository_id=?",repo.id());
    }

    @Transactional
    public void remove(Principal actor, UUID workspace, UUID project) {
        context.requireProjectCreator(actor, workspace, project);
        jdbc.update("DELETE FROM ai_source_scans WHERE project_id=? AND workspace_id=?", project, workspace);
        source.evict(project);
    }

    @Transactional(readOnly = true)
    public Status status(Principal actor, UUID workspace, UUID project) {
        context.requireProjectCreator(actor, workspace, project);
        var repo = source.select(workspace, project);
        Scan scan = jdbc.query("""
                SELECT grant_id,state,automatic,finished_at,error_code FROM ai_source_scans
                WHERE project_id=? AND workspace_id=? AND repository_id=? AND requested_by=?
                """, (rs, n) -> new Scan(rs.getObject(1,UUID.class), rs.getString(2), rs.getBoolean(3),
                rs.getObject(4,OffsetDateTime.class), rs.getString(5)), project,workspace,repo.id(),actor.userId())
                .stream().findFirst().orElse(null);
        if (scan == null) return new Status("IDLE", false, null, null, List.of());
        access.requireStillValid(actor, workspace, project, REPOSITORY_CONTEXT, scan.grant());
        var branches = jdbc.query("""
                SELECT h.branch,h.sha,h.is_default,g.file_count,g.omitted,g.line_count,g.symbols,g.links,g.truncated,h.error_code
                FROM ai_source_heads h LEFT JOIN ai_source_graphs g USING(repository_id,sha)
                WHERE h.repository_id=? ORDER BY h.is_default DESC,h.branch
                """, (rs, n) -> new Head(rs.getString(1),rs.getString(2),rs.getBoolean(3),
                rs.getObject(4,Integer.class),rs.getObject(5,Integer.class),rs.getObject(6,Integer.class),
                rs.getObject(7,Integer.class),rs.getObject(8,Integer.class),rs.getBoolean(9),rs.getString(10)), repo.id());
        return new Status(scan.state(), scan.automatic(), scan.finished(), scan.error(),
                "FAILED".equals(scan.state()) ? List.of() : branches);
    }

    /** Keep commit counts distinct. Never imply that cached statistics describe a newer branch head. */
    Map<String, Object> comparison(Principal actor, UUID workspace, UUID project, UUID connection) {
        var status = status(actor, workspace, project);
        if (!List.of("READY","PARTIAL").contains(status.state())) {
            throw AiException.conflict("SOURCE_INDEX_PENDING", "Complete a scan first.");
        }
        var repo = source.select(workspace,project);
        if (!repo.id().equals(connection)) throw AiException.conflict("SOURCE_CONNECTION_CHANGED","Connection changed.");
        List<SourceRevision> live;
        try {
            live = source.branches(repo);
        } catch (com.project.devsphere.gitintegration.infrastructure.GitHubApiUnavailableException ex) {
            throw AiException.unprocessable("SOURCE_UNAVAILABLE","Cannot read branch heads.");
        }
        var byName = status.branches().stream().collect(Collectors.toMap(Head::branch, h -> h));
        var covered = live.stream().filter(revision -> {
            var head = byName.get(revision.branch());
            return head != null && head.commit().equals(revision.sha()) && head.indexedFiles() != null;
        }).map(revision -> byName.get(revision.branch())).toList();
        var distinct = covered.stream().map(Head::commit).distinct().count();
        var sample = covered.stream().limit(20).map(h -> Map.of(
                "branch",ProjectAiContext.redactSensitive(h.branch()), "sha",h.commit(),
                "files",h.indexedFiles(), "omitted",h.omittedFiles(), "lines",h.lines(),
                "symbols",h.symbols(), "possibleLinks",h.links(),"graphTruncated",h.truncated())).toList();
        return Map.of("totalBranches",live.size(),"currentIndexedBranches",covered.size(),
                "unindexedOrChanged",live.size()-covered.size(),"distinctIndexedCommits",distinct,
                "sampleOfCurrentHeads",sample);
    }

    @Transactional(readOnly = true)
    public Details details(Principal actor, UUID workspace, UUID project, String sha, String filter) {
        var status = status(actor, workspace, project);
        if (status.branches().stream().noneMatch(h -> h.commit().equals(sha) && h.indexedFiles() != null))
            throw AiException.notFound("Revision not indexed.");
        var encrypted = jdbc.queryForList("""
                SELECT g.encrypted_graph FROM ai_source_graphs g JOIN ai_source_scans s USING(repository_id)
                WHERE s.workspace_id=? AND s.project_id=? AND s.requested_by=? AND g.sha=? AND s.state IN ('READY','PARTIAL','RUNNING')
                """, String.class, workspace, project, actor.userId(), sha);
        if (encrypted.isEmpty()) throw AiException.notFound("Revision not indexed.");
        RepositoryGraph graph;
        try {
            graph = json.readValue(cipher.decrypt(encrypted.getFirst()), RepositoryGraph.class);
        } catch (JsonProcessingException e) {
            throw AiException.conflict("SOURCE_INDEX_INVALID","Rebuild the index.");
        }
        String query = filter.strip().toLowerCase(java.util.Locale.ROOT);
        var links = graph.files().stream().flatMap(node -> node.references().stream().map(ref ->
                        new Link(node.path(),ref.line(),ref.symbol(),ref.target(),ref.declaration())))
                .filter(link -> query.isEmpty() || (link.file()+" "+link.target()+" "+link.symbol())
                        .toLowerCase(java.util.Locale.ROOT).contains(query))
                .limit(50).toList();
        return new Details(sha,graph.overview(),links);
    }

    // Claim and renew a lease without holding a transaction during remote requests.
    Job claim() {
        return jdbc.query("""
                WITH candidate AS (
                    SELECT project_id FROM ai_source_scans
                    WHERE (state<>'RUNNING' AND due_at<=now()) OR (state='RUNNING' AND lease_until<now())
                    ORDER BY due_at NULLS FIRST LIMIT 1 FOR UPDATE SKIP LOCKED
                )
                UPDATE ai_source_scans s SET state='RUNNING',run_id=gen_random_uuid(),started_at=now(),due_at=NULL,
                    lease_until=now()+interval '5 minutes',finished_at=NULL,error_code=NULL
                FROM candidate c WHERE s.project_id=c.project_id RETURNING s.*
                """, (rs,n) -> new Job(rs.getObject("project_id",UUID.class),rs.getObject("workspace_id",UUID.class),
                rs.getObject("repository_id",UUID.class),rs.getObject("grant_id",UUID.class),rs.getObject("run_id",UUID.class),
                new Principal(rs.getObject("requested_by",UUID.class),rs.getObject("session_id",UUID.class),null,null)))
                .stream().findFirst().orElse(null);
    }

    RepositoryAiSource.Selection verify(Job job) {
        context.requireProjectCreator(job.actor(),job.workspace(),job.project());
        access.requireStillValid(job.actor(),job.workspace(),job.project(),REPOSITORY_CONTEXT,job.grant());
        var repo = source.select(job.workspace(),job.project());
        if (!repo.id().equals(job.repo()) || jdbc.update("""
                UPDATE ai_source_scans SET lease_until=now()+interval '5 minutes'
                WHERE project_id=? AND run_id=? AND state='RUNNING'
                """,job.project(),job.run()) != 1) throw new AccessDeniedException("Scan no longer active.");
        return repo;
    }

    @Transactional
    public List<SourceRevision> prepare(Job job, List<SourceRevision> heads) {
        verify(job);
        if (heads.isEmpty()) throw AiException.unprocessable("SOURCE_EMPTY","No branches available.");
        jdbc.update("DELETE FROM ai_source_heads WHERE repository_id=?",job.repo());
        jdbc.batchUpdate("""
                INSERT INTO ai_source_heads(repository_id,branch,sha,is_default) VALUES (?,?,?,?)
                """, heads, 250, (ps, head) -> {
            ps.setObject(1,job.repo());
            ps.setString(2,head.branch());
            ps.setString(3,head.sha());
            ps.setBoolean(4,heads.getFirst().branch().equals(head.branch()));
        });
        jdbc.update("""
                DELETE FROM ai_source_graphs g WHERE repository_id=? AND NOT EXISTS
                (SELECT 1 FROM ai_source_heads h WHERE h.repository_id=g.repository_id AND h.sha=g.sha)
                """,job.repo());
        var seen = new java.util.HashSet<>(jdbc.queryForList(
                "SELECT sha FROM ai_source_graphs WHERE repository_id=?",String.class,job.repo()));
        return heads.stream().filter(h -> seen.add(h.sha())).toList();
    }

    @Transactional
    public void save(Job job, SourceRevision head, RepositoryGraph graph) {
        String encrypted;
        try {
            encrypted = cipher.encrypt(json.writeValueAsString(graph));
        } catch (JsonProcessingException ex) {
            throw AiException.unprocessable("SOURCE_INDEX_INVALID","Could not save inventory.");
        }
        verify(job);
        jdbc.update("""
                INSERT INTO ai_source_graphs(repository_id,sha,file_count,omitted,line_count,symbols,links,truncated,encrypted_graph)
                VALUES (?,?,?,?,?,?,?,?,?)
                """, job.repo(), head.sha(), graph.files().size(), graph.excluded(), graph.lines(), graph.symbols(),
                graph.links(), graph.truncated(), encrypted);
    }

    void failedHead(Job job, SourceRevision head, String code) {
        jdbc.update("""
                UPDATE ai_source_heads h SET error_code=? FROM ai_source_scans s
                WHERE s.run_id=? AND h.repository_id=s.repository_id AND h.sha=?
                """,code,job.run(),head.sha());
    }

    void finish(Job job, String state, String error, boolean retry) {
        // Preserve an event that arrived while GitHub was being read.
        jdbc.update("""
                UPDATE ai_source_scans SET state=?,error_code=?,lease_until=NULL,finished_at=now(),
                automatic=automatic AND ?, due_at=CASE WHEN automatic AND ?
                THEN coalesce(due_at,now()+interval '30 minutes') END WHERE project_id=? AND run_id=?
                """,state,error,retry,retry,job.project(),job.run());
    }
}
