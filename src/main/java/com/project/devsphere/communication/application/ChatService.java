package com.project.devsphere.communication.application;

import com.project.devsphere.ai.application.AiExecutionService;
import com.project.devsphere.communication.api.dto.ChatMessageResponse;
import com.project.devsphere.communication.domain.ChatChannel;
import com.project.devsphere.communication.domain.ChatChannelMember;
import com.project.devsphere.communication.domain.ChatMessage;
import com.project.devsphere.communication.infrastructure.persistence.ChatChannelMemberRepository;
import com.project.devsphere.communication.infrastructure.persistence.ChatChannelRepository;
import com.project.devsphere.communication.infrastructure.persistence.ChatMessageRepository;
import com.project.devsphere.identity.application.AccessPolicy;
import com.project.devsphere.identity.application.ProjectScope;
import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.domain.ProjectRole;
import com.project.devsphere.notification.application.NotificationService;
import com.project.devsphere.realtime.application.RealtimeEventPublisher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class ChatService {

    private static final Logger log = LoggerFactory.getLogger(ChatService.class);
    private static final Pattern PROJECT_AI_MENTION = Pattern.compile("(?i)(?:^|[^\\w.])@projectai(?![\\w-])");
    private static final String INTERNAL_ROLE_NAMES = ProjectRole.INTERNAL.stream()
            .map(ProjectRole::name).sorted().collect(Collectors.joining(","));

    private final ChatChannelRepository chatChannelRepository;
    private final ChatChannelMemberRepository chatChannelMemberRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final AccessPolicy accessPolicy;
    private final NotificationService notificationService;
    private final JdbcTemplate jdbcTemplate;
    private final ObjectProvider<RealtimeEventPublisher> realtimeEventPublisher;
    private final ObjectProvider<AiExecutionService> aiExecutionService;
    private final ObjectProvider<TransactionTemplate> transactionTemplate;

    public ChatService(
            ChatChannelRepository chatChannelRepository,
            ChatChannelMemberRepository chatChannelMemberRepository,
            ChatMessageRepository chatMessageRepository,
            AccessPolicy accessPolicy,
            NotificationService notificationService,
            JdbcTemplate jdbcTemplate) {
        this(chatChannelRepository, chatChannelMemberRepository, chatMessageRepository,
                accessPolicy, notificationService, jdbcTemplate, null, null, null);
    }

    public ChatService(
            ChatChannelRepository chatChannelRepository,
            ChatChannelMemberRepository chatChannelMemberRepository,
            ChatMessageRepository chatMessageRepository,
            AccessPolicy accessPolicy,
            NotificationService notificationService,
            JdbcTemplate jdbcTemplate,
            ObjectProvider<RealtimeEventPublisher> realtimeEventPublisher) {
        this(chatChannelRepository, chatChannelMemberRepository, chatMessageRepository,
                accessPolicy, notificationService, jdbcTemplate, realtimeEventPublisher, null, null);
    }

    public ChatService(
            ChatChannelRepository chatChannelRepository,
            ChatChannelMemberRepository chatChannelMemberRepository,
            ChatMessageRepository chatMessageRepository,
            AccessPolicy accessPolicy,
            NotificationService notificationService,
            JdbcTemplate jdbcTemplate,
            ObjectProvider<RealtimeEventPublisher> realtimeEventPublisher,
            ObjectProvider<AiExecutionService> aiExecutionService) {
        this(chatChannelRepository, chatChannelMemberRepository, chatMessageRepository,
                accessPolicy, notificationService, jdbcTemplate, realtimeEventPublisher, aiExecutionService, null);
    }

    @Autowired
    public ChatService(
            ChatChannelRepository chatChannelRepository,
            ChatChannelMemberRepository chatChannelMemberRepository,
            ChatMessageRepository chatMessageRepository,
            AccessPolicy accessPolicy,
            NotificationService notificationService,
            JdbcTemplate jdbcTemplate,
            ObjectProvider<RealtimeEventPublisher> realtimeEventPublisher,
            ObjectProvider<AiExecutionService> aiExecutionService,
            ObjectProvider<TransactionTemplate> transactionTemplate) {
        this.chatChannelRepository = Objects.requireNonNull(chatChannelRepository, "chatChannelRepository must not be null");
        this.chatChannelMemberRepository = Objects.requireNonNull(chatChannelMemberRepository, "chatChannelMemberRepository must not be null");
        this.chatMessageRepository = Objects.requireNonNull(chatMessageRepository, "chatMessageRepository must not be null");
        this.accessPolicy = Objects.requireNonNull(accessPolicy, "accessPolicy must not be null");
        this.notificationService = Objects.requireNonNull(notificationService, "notificationService must not be null");
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.realtimeEventPublisher = realtimeEventPublisher;
        this.aiExecutionService = aiExecutionService;
        this.transactionTemplate = transactionTemplate;
    }

    @Transactional
    public ChatChannel createChannel(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            ChatChannel.Type type,
            String name,
            UUID workItemId) {

        if (type == null) {
            throw ChatException.validationFailed("Channel type must not be null");
        }

        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
        requireChannelAccess(scope, type, true);
        requireClientChannelManager(scope, type);

        // Validation: (type = 'TASK') = (work_item_id IS NOT NULL)
        if (type == ChatChannel.Type.TASK && workItemId == null) {
            throw ChatException.validationFailed("TASK channel requires workItemId");
        }
        if (type == ChatChannel.Type.TASK) {
            Integer wiCount = jdbcTemplate.queryForObject(
                    "SELECT COUNT(1) FROM work_items WHERE id = ? AND project_id = ? AND deleted_at IS NULL",
                    Integer.class, workItemId, projectId
            );
            if (wiCount == null || wiCount == 0) {
                throw ChatException.validationFailed("Work item not found in project: " + workItemId);
            }
        }
        if (type != ChatChannel.Type.TASK && workItemId != null) {
            throw ChatException.validationFailed("Non-TASK channel must not specify workItemId");
        }

        // Validation: type NOT IN ('TASK','PROJECT','CLIENT_PM') OR project_id IS NOT NULL
        if ((type == ChatChannel.Type.TASK || type == ChatChannel.Type.PROJECT || type == ChatChannel.Type.CLIENT_PM) && projectId == null) {
            throw ChatException.validationFailed("Project ID required for channel type: " + type);
        }

        ChatChannel channel = new ChatChannel();
        channel.setWorkspaceId(workspaceId);
        channel.setProjectId(projectId);
        channel.setWorkItemId(workItemId);
        channel.setType(type);
        channel.setName(name);
        channel.setCreatedBy(principal.userId());
        channel.setVersion(0L);

        ChatChannel savedChannel = chatChannelRepository.save(channel);

        // Automatically add creator to chat_channel_members
        ChatChannelMember member = new ChatChannelMember();
        member.setWorkspaceId(workspaceId);
        member.setProjectId(projectId);
        member.setChannelId(savedChannel.getId());
        member.setUserId(principal.userId());
        member.setJoinedAt(Instant.now());
        member.setMuted(false);
        member.setVersion(0L);
        chatChannelMemberRepository.save(member);

        return savedChannel;
    }

    @Transactional(readOnly = true)
    public List<ChatChannel> listChannels(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {

        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);
        return chatChannelRepository.findUserChannels(workspaceId, projectId, principal.userId()).stream()
                .filter(channel -> channel.getType() == ChatChannel.Type.CLIENT_PM
                        ? scope.hasRole(ProjectRole.CLIENT) || scope.hasRole(ProjectRole.PM)
                        : scope.hasAnyRole(ProjectRole.INTERNAL))
                .toList();
    }

    @Transactional
    public ChatChannelMember addMember(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID channelId,
            UUID userId) {

        if (userId == null) {
            throw ChatException.validationFailed("userId must not be null");
        }

        ProjectScope scope = accessPolicy.requireProjectMember(principal, workspaceId, projectId);

        ChatChannel channel = chatChannelRepository.findByIdAndWorkspaceIdAndProjectId(channelId, workspaceId, projectId)
                .orElseThrow(() -> ChatException.channelNotFound("Chat channel not found: " + channelId));
        requireChannelAccess(scope, channel.getType(), true);
        requireClientChannelManager(scope, channel.getType());

        // Caller must be project PM or an active member of this channel
        boolean isCallerMember = chatChannelMemberRepository.existsByChannelIdAndUserId(channelId, principal.userId());
        if (!scope.hasRole(ProjectRole.PM) && !isCallerMember) {
            throw ChatException.accessDenied("Caller must be a channel member or project PM to add members");
        }

        // Verify target user is active workspace member
        String wmSql = """
                SELECT COUNT(1)
                FROM workspace_members wm
                JOIN users u ON u.id = wm.user_id
                WHERE wm.workspace_id = ?
                  AND wm.user_id = ?
                  AND wm.status = 'ACTIVE'
                  AND u.status = 'ACTIVE'
                """;
        Integer wmCount = jdbcTemplate.queryForObject(wmSql, Integer.class, workspaceId, userId);
        if (wmCount == null || wmCount == 0) {
            throw ChatException.validationFailed("Channel member requires active Workspace membership");
        }

        // Verify target user is active project member (if project_id != null)
        if (projectId != null) {
            String pmSql = """
                    SELECT COUNT(1)
                    FROM project_members pm
                    WHERE pm.project_id = ?
                      AND pm.user_id = ?
                      AND pm.status = 'ACTIVE'
                    """;
            Integer pmCount = jdbcTemplate.queryForObject(pmSql, Integer.class, projectId, userId);
            if (pmCount == null || pmCount == 0) {
                throw ChatException.validationFailed("Channel member requires Project membership");
            }

            // Role constraints for target user
            if (channel.getType() == ChatChannel.Type.CLIENT_PM) {
                Boolean isClient = jdbcTemplate.queryForObject("SELECT ds_has_project_role(?, ?, 'CLIENT')", Boolean.class, projectId, userId);
                Boolean isPm = jdbcTemplate.queryForObject("SELECT ds_has_project_role(?, ?, 'PM')", Boolean.class, projectId, userId);
                if (!Boolean.TRUE.equals(isPm) && !Boolean.TRUE.equals(isClient)) {
                    throw ChatException.accessDenied("CLIENT_PM channel requires CLIENT or PM");
                }
            } else {
                Boolean internal = jdbcTemplate.queryForObject("""
                        SELECT EXISTS (
                            SELECT 1 FROM project_member_roles r
                            JOIN project_members m ON m.id=r.project_member_id AND m.project_id=r.project_id
                            WHERE m.project_id=? AND m.user_id=? AND r.revoked_at IS NULL AND r.role<>'CLIENT'
                        )
                        """, Boolean.class, projectId, userId);
                if (!Boolean.TRUE.equals(internal)) {
                    throw ChatException.clientRestricted("CLIENT-only member cannot enter internal channel");
                }
            }
        }

        // Check if user is already a member
        if (chatChannelMemberRepository.existsByChannelIdAndUserId(channelId, userId)) {
            throw ChatException.duplicateMember("User is already a member of this channel: " + userId);
        }

        ChatChannelMember member = new ChatChannelMember();
        member.setWorkspaceId(workspaceId);
        member.setProjectId(projectId);
        member.setChannelId(channelId);
        member.setUserId(userId);
        member.setJoinedAt(Instant.now());
        member.setMuted(false);
        member.setVersion(0L);

        return chatChannelMemberRepository.save(member);
    }

    public ChatMessage sendMessage(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID channelId,
            String body,
            List<UUID> mentions,
            UUID replyToId) {

        boolean outerTxActive = TransactionSynchronizationManager.isSynchronizationActive();
        TransactionTemplate txTemplate = transactionTemplate == null ? null : transactionTemplate.getIfAvailable();

        ChatMessage saved;
        if (!outerTxActive && txTemplate != null) {
            saved = txTemplate.execute(status -> persistAndNotifyUserMessage(
                    principal, workspaceId, projectId, channelId, body, mentions, replyToId));
        } else {
            saved = persistAndNotifyUserMessage(
                    principal, workspaceId, projectId, channelId, body, mentions, replyToId);
        }

        // Best-effort post-commit @ProjectAI reply trigger (TX already committed & DB connection released when !outerTxActive)
        AiExecutionService aiExec = aiExecutionService == null ? null : aiExecutionService.getIfAvailable();
        if (aiExec != null && saved != null && projectId != null && containsProjectAiMention(saved.getBody())) {
            UUID savedMessageId = saved.getId();
            String promptBody = saved.getBody();
            Runnable aiTrigger = () -> triggerProjectAiBestEffort(
                    aiExec, principal, workspaceId, projectId, channelId, savedMessageId, promptBody);
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        aiTrigger.run();
                    }
                });
            } else {
                aiTrigger.run();
            }
        }

        return saved;
    }

    private ChatMessage persistAndNotifyUserMessage(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID channelId,
            String body,
            List<UUID> mentions,
            UUID replyToId) {

        if (body == null || body.trim().isEmpty()) {
            throw ChatException.validationFailed("Message body must not be blank");
        }

        ProjectScope scope = verifyChannelTenantAccess(principal, workspaceId, projectId);

        ChatChannel channel = chatChannelRepository.findByIdAndWorkspaceIdAndProjectId(channelId, workspaceId, projectId)
                .orElseThrow(() -> ChatException.channelNotFound("Chat channel not found: " + channelId));

        if (scope != null) requireChannelAccess(scope, channel.getType(), true);

        // Sender must be an active channel member
        if (!chatChannelMemberRepository.existsByChannelIdAndUserId(channelId, principal.userId())) {
            throw ChatException.notChannelMember("Sender is not an active channel member");
        }

        // Check mentions
        UUID[] mentionArray = new UUID[0];
        if (mentions != null && !mentions.isEmpty()) {
            for (UUID mentionId : mentions) {
                if (!chatChannelMemberRepository.existsByChannelIdAndUserId(channelId, mentionId)) {
                    throw ChatException.mentionNotMember("Mention must reference channel membership: " + mentionId);
                }
            }
            mentionArray = mentions.toArray(new UUID[0]);
        }

        // Check reply
        if (replyToId != null) {
            ChatMessage reply = chatMessageRepository.findById(replyToId)
                    .orElseThrow(() -> ChatException.replyMismatch("Reply message not found: " + replyToId));
            if (!channelId.equals(reply.getChannelId())
                    || !Objects.equals(workspaceId, reply.getWorkspaceId())
                    || !Objects.equals(projectId, reply.getProjectId())) {
                throw ChatException.replyMismatch("Reply message must belong to the same channel");
            }
        }

        ChatMessage message = new ChatMessage();
        message.setWorkspaceId(workspaceId);
        message.setProjectId(projectId);
        message.setChannelId(channelId);
        message.setSenderId(principal.userId());
        message.setSenderKind(ChatMessage.SenderKind.USER);
        message.setBody(body.trim());
        message.setMentions(mentionArray);
        message.setReplyToId(replyToId);
        message.setSentAt(Instant.now());
        message.setVersion(0L);

        ChatMessage saved = chatMessageRepository.save(message);

        // Notify mentions via NotificationService
        if (mentions != null) {
            for (UUID mentionId : mentions) {
                if (!mentionId.equals(principal.userId()) && canReceiveMention(channelId, mentionId)) {
                    String channelName = channel.getName() != null && !channel.getName().isBlank()
                            ? channel.getName()
                            : "chat channel";
                    String eventKey = "chat:mention:" + channelId + ":" + saved.getId() + ":" + mentionId;
                    String preview = body.length() > 60 ? body.substring(0, 57) + "..." : body;
                    notificationService.createNotification(
                            workspaceId,
                            mentionId,
                            projectId,
                            "CHAT_MENTION",
                            eventKey,
                            "Mentioned in " + channelName,
                            "You were mentioned in " + channelName + ": \"" + preview + "\"",
                            "/workspaces/" + workspaceId + "/projects/" + projectId + "/chat/" + channelId
                    );
                }
            }
        }

        // Publish real-time chat message event after transaction commit
        RealtimeEventPublisher publisher = realtimeEventPublisher == null ? null : realtimeEventPublisher.getIfAvailable();
        if (publisher != null && saved != null && workspaceId != null && projectId != null && channelId != null) {
            publisher.publishChatMessage(workspaceId, projectId, channelId, ChatMessageResponse.from(saved));
        }

        return saved;
    }

    private boolean canReceiveMention(UUID channelId, UUID recipientId) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
                SELECT EXISTS (
                    SELECT 1
                    FROM chat_channels c
                    JOIN chat_channel_members cm ON cm.channel_id = c.id AND cm.workspace_id = c.workspace_id
                        AND cm.project_id IS NOT DISTINCT FROM c.project_id
                    JOIN workspace_members wm ON wm.workspace_id = c.workspace_id AND wm.user_id = cm.user_id
                    JOIN users u ON u.id = cm.user_id
                    WHERE c.id = ? AND cm.user_id = ?
                      AND wm.status = 'ACTIVE' AND u.status = 'ACTIVE' AND u.email_verified_at IS NOT NULL
                      AND (c.project_id IS NULL
                           OR EXISTS (
                               SELECT 1
                               FROM unnest(CASE WHEN c.type = 'CLIENT_PM' THEN ARRAY['PM', 'CLIENT']
                                               ELSE string_to_array(?, ',') END) AS allowed(role_name)
                               WHERE ds_has_project_role(c.project_id, cm.user_id, allowed.role_name)
                           ))
                )
                """, Boolean.class, channelId, recipientId, INTERNAL_ROLE_NAMES));
    }

    private static boolean containsProjectAiMention(String body) {
        return body != null && PROJECT_AI_MENTION.matcher(body).find();
    }

    private void triggerProjectAiBestEffort(
            AiExecutionService aiExec,
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID channelId,
            UUID userMessageId,
            String promptBody) {
        try {
            aiExec.executeProjectAiChat(
                    principal,
                    workspaceId,
                    projectId,
                    channelId,
                    userMessageId,
                    promptBody,
                    (aiJobId, replyBody, modelName) -> {
                        ChatMessage aiMessage = new ChatMessage();
                        aiMessage.setWorkspaceId(workspaceId);
                        aiMessage.setProjectId(projectId);
                        aiMessage.setChannelId(channelId);
                        aiMessage.setSenderId(null);
                        aiMessage.setSenderKind(ChatMessage.SenderKind.AI);
                        aiMessage.setAiJobId(aiJobId);
                        aiMessage.setReplyToId(userMessageId);
                        aiMessage.setBody(replyBody);
                        aiMessage.setMentions(new UUID[0]);
                        Map<String, Object> provenance = new LinkedHashMap<>();
                        provenance.put("schemaVersion", 1);
                        provenance.put("aiJobId", aiJobId.toString());
                        if (modelName != null && !modelName.isBlank()) {
                            provenance.put("model", modelName);
                        }
                        aiMessage.setProvenance(provenance);
                        aiMessage.setSentAt(Instant.now());
                        aiMessage.setVersion(0L);

                        ChatMessage savedReply = chatMessageRepository.save(aiMessage);
                        RealtimeEventPublisher publisher = realtimeEventPublisher == null
                                ? null : realtimeEventPublisher.getIfAvailable();
                        if (publisher != null) {
                            publisher.publishChatMessage(
                                    workspaceId, projectId, channelId, ChatMessageResponse.from(savedReply));
                        }
                    }
            );
        } catch (RuntimeException ex) {
            log.warn("Best-effort @ProjectAI hook failed for message {}: {}", userMessageId, ex.getMessage());
        }
    }

    @Transactional(readOnly = true)
    public Page<ChatMessage> listMessages(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId,
            UUID channelId,
            Pageable pageable) {

        ProjectScope scope = verifyChannelTenantAccess(principal, workspaceId, projectId);

        ChatChannel channel = chatChannelRepository.findByIdAndWorkspaceIdAndProjectId(channelId, workspaceId, projectId)
                .orElseThrow(() -> ChatException.channelNotFound("Chat channel not found: " + channelId));

        if (scope != null) requireChannelAccess(scope, channel.getType(), false);

        if (!chatChannelMemberRepository.existsByChannelIdAndUserId(channelId, principal.userId())) {
            throw ChatException.notChannelMember("Caller is not an active channel member");
        }

        return chatMessageRepository.findByChannelIdOrderBySentAtAsc(channelId, pageable);
    }

    private ProjectScope verifyChannelTenantAccess(
            SessionService.Principal principal,
            UUID workspaceId,
            UUID projectId) {
        if (projectId != null) {
            return accessPolicy.requireProjectMember(principal, workspaceId, projectId);
        }
        accessPolicy.requireWorkspaceMember(principal, workspaceId);
        return null;
    }

    private static void requireChannelAccess(ProjectScope scope, ChatChannel.Type type, boolean write) {
        if (type == ChatChannel.Type.CLIENT_PM) {
            if (!scope.hasRole(ProjectRole.CLIENT) && !scope.hasRole(ProjectRole.PM)) {
                throw ChatException.accessDenied("CLIENT_PM channel requires CLIENT or PM");
            }
            return;
        }
        if (!scope.hasAnyRole(ProjectRole.INTERNAL)) {
            throw ChatException.clientRestricted("CLIENT-only member cannot enter internal channel");
        }
        if (write && scope.roles().stream().allMatch(role -> role == ProjectRole.VIEWER || role == ProjectRole.CLIENT)) {
            throw ChatException.accessDenied("Viewer has read-only access to internal channels");
        }
    }

    private static void requireClientChannelManager(ProjectScope scope, ChatChannel.Type type) {
        if (type == ChatChannel.Type.CLIENT_PM && !scope.hasRole(ProjectRole.PM)) {
            throw ChatException.accessDenied("Only the project manager can manage Client–PM channels");
        }
    }
}
