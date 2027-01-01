package com.project.devsphere.storage.application;

import com.project.devsphere.administration.application.AuditLogService;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.SessionService.Principal;
import com.project.devsphere.workspace.application.WorkspaceProjectException;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class ProjectFiles {
    public record Policy(Integer days, long version) {}
    public record FileInfo(UUID id, String filename, String contentType, long fileSize, String kind,
                           String uploader, boolean mine, OffsetDateTime createdAt) {}
    public record Library(List<FileInfo> files, boolean more, Integer days, OffsetDateTime expiresAt) {}
    private record Asset(UUID workspace, UUID project, UUID id, String key, String stagingKey, boolean blob) {}

    private final JdbcTemplate db;
    private final AccessPolicy access;
    private final StorageProvider storage;
    private final ObjectProvider<StorageObjectClient> clients;
    private final TransactionTemplate tx;
    private final AuditLogService audit;

    public ProjectFiles(JdbcTemplate db, AccessPolicy access, StorageProvider storage,
                        ObjectProvider<StorageObjectClient> clients, TransactionTemplate tx, AuditLogService audit) {
        this.db=db;
        this.access=access;
        this.storage=storage;
        this.clients=clients;
        this.tx=tx;
        this.audit=audit;
    }

    private Policy policy() {
        return db.query("SELECT days,version FROM project_file_retention",
                (rs,i) -> new Policy(rs.getObject(1,Integer.class),rs.getLong(2)))
                .stream().findFirst().orElse(new Policy(15,0));
    }

    public Policy read(Principal actor) {
        access.requireSystemAdmin(actor);
        return policy();
    }

    @Transactional
    public Policy save(Principal actor, Integer days, long version) {
        access.requireSystemAdmin(actor);
        if (days!=null && (days<1 || days>36500)) throw StorageException.validationFailed("Invalid retention period");
        db.execute("LOCK TABLE project_file_retention IN EXCLUSIVE MODE");
        if (policy().version()!=version) throw WorkspaceProjectException.planStale("Reload the retention policy");
        db.update("""
                INSERT INTO project_file_retention(days,updated_by) VALUES (?,?)
                ON CONFLICT(singleton) DO UPDATE SET days=excluded.days, updated_by=excluded.updated_by,
                updated_at=now(),version=project_file_retention.version+1
                """,days,actor.userId());
        audit.record(actor.userId(),"FILE_RETENTION_CHANGED","file_policy",null,
                Map.of("days",days==null ? "FOREVER" : days));
        return policy();
    }

    // Match the download visibility rules, including private channels and removed messages.
    private static final String VISIBLE = """
            FROM attachments a LEFT JOIN users u ON u.id=a.uploaded_by
            WHERE a.workspace_id=? AND a.project_id=? AND a.deleted_at IS NULL AND a.scan_status='CLEAN'
            AND (a.kind<>'CHAT_FILE' OR EXISTS(
                SELECT 1 FROM chat_messages m JOIN chat_channels c
                    ON c.id=m.channel_id AND c.project_id=m.project_id AND c.workspace_id=m.workspace_id
                JOIN chat_channel_members cm ON cm.channel_id=c.id AND cm.project_id=c.project_id AND cm.workspace_id=c.workspace_id
                WHERE m.id=a.chat_message_id AND m.project_id=a.project_id AND m.workspace_id=a.workspace_id
                    AND m.deleted_at IS NULL AND cm.user_id=?
                    AND (c.type<>'CLIENT_PM' OR ds_has_project_role(m.project_id,cm.user_id,'PM'))))
            """;

    @Transactional(readOnly=true)
    public Library list(Principal actor, UUID ws, UUID project, String query, boolean mine, String kind, int offset) {
        access.requireInternalProjectMember(actor,ws,project);
        if (query.length()>200 || offset<0) throw StorageException.validationFailed("Invalid filter");
        var files=db.query("""
                SELECT a.id,a.filename,a.content_type,a.file_size,a.kind,u.display_name,a.uploaded_by=?,a.created_at
                """ + VISIBLE + """
                AND (NOT ? OR a.uploaded_by=?) AND (?='' OR a.kind=?)
                AND strpos(lower(a.filename),lower(?))>0 ORDER BY a.created_at DESC,a.id DESC LIMIT 41 OFFSET ?
                """, (rs,i) -> new FileInfo(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getLong(4),
                rs.getString(5),rs.getString(6),rs.getBoolean(7),rs.getObject(8,OffsetDateTime.class)),
                actor.userId(),ws,project,actor.userId(),mine,actor.userId(),kind,kind,query.strip(),offset);
        Integer days=policy().days();
        var end=db.queryForObject("SELECT files_closed_at FROM projects WHERE workspace_id=? AND id=?",
                OffsetDateTime.class,ws,project);
        return new Library(files.stream().limit(40).toList(),files.size()>40,days,
                end==null || days==null ? null : end.plusDays(days));
    }

    private static final String OBJECT = """
            SELECT a.workspace_id,a.project_id,a.id,a.storage_key,a.staging_key,
                EXISTS(SELECT 1 FROM attachment_blobs WHERE attachment_id=a.id)
            """;
    private static final org.springframework.jdbc.core.RowMapper<Asset> ROW = (rs,i) ->
            new Asset(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getObject(3,UUID.class),
                    rs.getString(4),rs.getString(5),rs.getBoolean(6));

    @Transactional
    public void remove(Principal actor, UUID ws, UUID project, UUID id) {
        access.requireInternalProjectMember(actor,ws,project);
        var asset=db.query(OBJECT+VISIBLE+" AND a.id=? AND a.uploaded_by=? FOR UPDATE OF a",ROW,
                ws,project,actor.userId(),id,actor.userId()).stream().findFirst()
                .orElseThrow(()->StorageException.attachmentNotFound("File unavailable"));
        erase(asset,actor.userId());
    }

    private void erase(Asset asset, UUID actor) {
        if (!asset.blob && "aws".equalsIgnoreCase(storage.mode())) {
            deleteRemote(asset,asset.key);
            if (asset.stagingKey!=null && !asset.stagingKey.equals(asset.key)) deleteRemote(asset,asset.stagingKey);
        }
        audit.record(new AuditLogService.AuditEvent(asset.workspace,asset.project,actor,
                actor==null ? "PROJECT_FILE_EXPIRED" : "PROJECT_FILE_DELETED","attachment",asset.id,null,null,Map.of()));
        // attachment_blobs is owned by the row and cascades on delete.
        db.update("DELETE FROM attachments WHERE workspace_id=? AND project_id=? AND id=?",asset.workspace,asset.project,asset.id);
    }

    private void deleteRemote(Asset asset,String key) {
        if (!key.startsWith("workspaces/"+asset.workspace+"/projects/"+asset.project+"/attachments/")) {
            throw StorageException.storageUnavailable("Invalid file scope");
        }
        clients.getObject().deleteObject(storage.generatePresignedDeleteUrl(key,60));
    }

    @Scheduled(initialDelay=60000, fixedDelay=3600000)
    public void purgeExpired() {
        // One short transaction per file. Recheck policy and closure under lock, including on multiple nodes.
        for (int i=0;i<200;i++) {
            Boolean found=tx.execute(status -> {
                db.execute("LOCK TABLE project_file_retention IN SHARE MODE");
                Integer days=policy().days();
                if (days==null) return false;
                var due=db.query(OBJECT+"""
                        FROM attachments a JOIN projects p ON p.id=a.project_id AND p.workspace_id=a.workspace_id
                        WHERE p.status IN ('COMPLETED','ARCHIVED')
                        AND p.files_closed_at <= now() - ? * interval '24 hours'
                        AND (NOT ? OR a.created_at < now() - interval '5 minutes')
                        AND (a.purge_retry_at IS NULL OR a.purge_retry_at<=now())
                        ORDER BY p.files_closed_at,a.id LIMIT 1 FOR UPDATE OF a,p SKIP LOCKED
                        """,ROW,days,"aws".equalsIgnoreCase(storage.mode()));
                if (due.isEmpty()) return false;
                var asset=due.getFirst();
                try {
                    erase(asset,null);
                } catch (StorageException ex) {
                    db.update("UPDATE attachments SET purge_retry_at=now()+interval '1 hour' WHERE id=?",asset.id);
                    LoggerFactory.getLogger(getClass()).warn("Project file cleanup deferred for {}",asset.id);
                }
                return true;
            });
            if (!Boolean.TRUE.equals(found)) return;
        }
    }
}
