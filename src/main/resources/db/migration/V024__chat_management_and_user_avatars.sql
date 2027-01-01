-- V024: User avatar binary storage, direct chat attachment blobs for all file types,
-- and soft-delete/channel-delete support in ds_chat_scope().

CREATE TABLE user_avatars (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    content_type varchar(64) NOT NULL CHECK (content_type IN ('image/png','image/jpeg','image/webp','image/gif')),
    file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 5242880),
    data bytea NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attachment_blobs (
    attachment_id uuid PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
    data bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION ds_chat_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c chat_channels%ROWTYPE;
BEGIN
    SELECT * INTO c FROM chat_channels WHERE id=NEW.channel_id;
    IF c.workspace_id IS DISTINCT FROM NEW.workspace_id OR c.project_id IS DISTINCT FROM NEW.project_id THEN
        RAISE EXCEPTION 'Channel scope mismatch' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='chat_channel_members' THEN
        IF NOT EXISTS (SELECT 1 FROM workspace_members wm JOIN users u ON u.id=wm.user_id
           WHERE wm.workspace_id=NEW.workspace_id AND wm.user_id=NEW.user_id AND wm.status='ACTIVE' AND u.status='ACTIVE') THEN
            RAISE EXCEPTION 'Channel member requires active Workspace membership' USING ERRCODE='23514';
        END IF;
        IF NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_members WHERE project_id=NEW.project_id AND user_id=NEW.user_id AND status='ACTIVE') THEN
            RAISE EXCEPTION 'Channel member requires Project membership' USING ERRCODE='23514';
        END IF;
        IF c.type IN ('TEAM','TASK','PROJECT','PRIVATE') AND ds_has_project_role(NEW.project_id,NEW.user_id,'CLIENT')
           AND NOT (ds_has_project_role(NEW.project_id,NEW.user_id,'PM') OR ds_has_project_role(NEW.project_id,NEW.user_id,'DEVELOPER') OR ds_has_project_role(NEW.project_id,NEW.user_id,'VIEWER')
             OR ds_has_project_role(NEW.project_id,NEW.user_id,'PO')
             OR ds_has_project_role(NEW.project_id,NEW.user_id,'QA')
             OR ds_has_project_role(NEW.project_id,NEW.user_id,'BA')
             OR ds_has_project_role(NEW.project_id,NEW.user_id,'SCRUM_MASTER')) THEN
            RAISE EXCEPTION 'CLIENT-only member cannot enter internal channel' USING ERRCODE='23514';
        END IF;
        IF c.type='CLIENT_PM' AND NOT (ds_has_project_role(NEW.project_id,NEW.user_id,'PM') OR ds_has_project_role(NEW.project_id,NEW.user_id,'CLIENT')) THEN
            RAISE EXCEPTION 'CLIENT_PM channel requires CLIENT or PM' USING ERRCODE='23514';
        END IF;
    ELSE
        -- Allow soft-deleting an existing message or clearing reply_to_id during channel cleanup
        -- even if the original sender or mentioned user was later removed from the channel.
        IF TG_OP = 'UPDATE'
           AND NEW.sender_id IS NOT DISTINCT FROM OLD.sender_id
           AND NEW.mentions IS NOT DISTINCT FROM OLD.mentions
           AND (NEW.deleted_at IS NOT NULL OR (NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL)) THEN
            RETURN NEW;
        END IF;
        IF NEW.sender_kind='USER' AND NOT EXISTS (
          SELECT 1 FROM chat_channel_members cm JOIN workspace_members wm ON wm.workspace_id=cm.workspace_id AND wm.user_id=cm.user_id
          JOIN users u ON u.id=cm.user_id WHERE cm.channel_id=NEW.channel_id AND cm.user_id=NEW.sender_id AND wm.status='ACTIVE' AND u.status='ACTIVE'
        ) THEN RAISE EXCEPTION 'Sender is not an active channel member' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT 1 FROM unnest(NEW.mentions) u WHERE NOT EXISTS (
            SELECT 1 FROM chat_channel_members cm WHERE cm.channel_id=NEW.channel_id AND cm.user_id=u
        )) THEN RAISE EXCEPTION 'Mention must reference channel membership' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
