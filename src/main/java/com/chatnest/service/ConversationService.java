package com.chatnest.service;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import com.chatnest.dto.Dtos.ConversationDto;
import com.chatnest.dto.Dtos.GroupRequest;
import com.chatnest.dto.Dtos.MembersRequest;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Conversation;
import com.chatnest.model.ConversationType;
import com.chatnest.model.Member;
import com.chatnest.model.MemberRole;
import com.chatnest.model.Message;
import com.chatnest.model.MessageType;
import com.chatnest.model.User;
import com.chatnest.repository.ConversationRepository;
import com.chatnest.repository.MemberRepository;
import com.chatnest.repository.UserRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class ConversationService {
    private static final int MAX_GROUP_MEMBERS = 50;

    private final ConversationRepository conversations;
    private final MemberRepository members;
    private final UserRepository users;
    private final MessageWriter writer;
    private final DtoMapper mapper;
    private final EventService events;
    private final NotificationService notifications;
    private final TransactionTemplate tx;

    /** Result of a membership change: the conversation plus the system message that describes it. */
    private record Change(Conversation conversation, Message systemMessage, List<User> added) {}

    public List<ConversationDto> list(Long userId) {
        return conversations.findForUser(userId).stream().map(c -> mapper.conversation(c, userId)).toList();
    }

    public ConversationDto get(Long userId, Long conversationId) {
        requireMember(conversationId, userId);
        return mapper.conversation(find(conversationId), userId);
    }

    // ---------------- direct chats ----------------
    public ConversationDto direct(Long userId, Long otherId) {
        if (userId.equals(otherId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "You cannot start a chat with yourself");
        }
        users.findById(otherId).filter(u -> !u.isBanned())
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        String key = Math.min(userId, otherId) + ":" + Math.max(userId, otherId);
        Conversation c = conversations.findByDirectKey(key).orElseGet(() -> createDirect(userId, otherId, key));
        return mapper.conversation(c, userId);
    }

    private Conversation createDirect(Long userId, Long otherId, String key) {
        try {
            return tx.execute(s -> {
                Instant now = Instant.now();
                Conversation c = conversations.save(Conversation.builder().type(ConversationType.DIRECT)
                        .directKey(key).createdBy(userId).createdAt(now).updatedAt(now).build());
                members.save(newMember(c.getId(), userId, MemberRole.MEMBER));
                members.save(newMember(c.getId(), otherId, MemberRole.MEMBER));
                return c;
            });
        } catch (DataIntegrityViolationException e) {
            // both users clicked "message" at the same moment: the other request created it first
            return conversations.findByDirectKey(key).orElseThrow();
        }
    }

    // ---------------- groups ----------------
    public ConversationDto createGroup(Long userId, GroupRequest req) {
        Set<Long> ids = new LinkedHashSet<>(req.memberIds());
        ids.remove(userId);
        if (ids.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Add at least one other member");
        }
        if (ids.size() + 1 > MAX_GROUP_MEMBERS) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "A group can have at most " + MAX_GROUP_MEMBERS + " members");
        }
        if (users.findAllById(ids).size() != ids.size()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "One or more users do not exist");
        }
        String creatorName = users.findById(userId).map(User::getName).orElse("Someone");
        String groupName = req.name().trim();

        Change change = tx.execute(s -> {
            Instant now = Instant.now();
            Conversation c = conversations.save(Conversation.builder().type(ConversationType.GROUP).name(groupName)
                    .createdBy(userId).createdAt(now).updatedAt(now).build());
            members.save(newMember(c.getId(), userId, MemberRole.ADMIN));
            ids.forEach(id -> members.save(newMember(c.getId(), id, MemberRole.MEMBER)));
            Message sys = writer.append(c, 0, creatorName + " created the group \"" + groupName + "\"",
                    MessageType.SYSTEM, "sys-" + UUID.randomUUID());
            return new Change(c, sys, List.of());
        });

        for (Long id : ids) {
            notifications.create(id, "GROUP", "Added to " + groupName, creatorName + " added you to the group",
                    change.conversation().getId());
        }
        pushConversation(change.conversation());
        return mapper.conversation(change.conversation(), userId);
    }

    public ConversationDto addMembers(Long userId, Long conversationId, MembersRequest req) {
        String actor = users.findById(userId).map(User::getName).orElse("Someone");
        Set<Long> ids = new LinkedHashSet<>(req.userIds());
        Map<Long, User> found = users.findAllById(ids).stream().collect(Collectors.toMap(User::getId, Function.identity()));
        if (found.size() != ids.size()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "One or more users do not exist");
        }
        Change change = tx.execute(s -> {
            Conversation c = lock(conversationId);
            requireGroupAdmin(c, userId);
            List<Member> current = members.findByConversationId(conversationId);
            Set<Long> existing = current.stream().map(Member::getUserId).collect(Collectors.toSet());
            List<User> toAdd = found.values().stream().filter(u -> !existing.contains(u.getId())).toList();
            if (toAdd.isEmpty()) {
                throw new ApiException(HttpStatus.CONFLICT, "Those users are already in the group");
            }
            if (current.size() + toAdd.size() > MAX_GROUP_MEMBERS) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "A group can have at most " + MAX_GROUP_MEMBERS + " members");
            }
            toAdd.forEach(u -> members.save(newMember(conversationId, u.getId(), MemberRole.MEMBER)));
            String names = toAdd.stream().map(User::getName).collect(Collectors.joining(", "));
            Message sys = writer.append(c, 0, actor + " added " + names, MessageType.SYSTEM, "sys-" + UUID.randomUUID());
            return new Change(c, sys, toAdd);
        });
        change.added().forEach(u -> notifications.create(u.getId(), "GROUP", "Added to " + change.conversation().getName(),
                actor + " added you to the group", conversationId));
        announce(change);
        return mapper.conversation(change.conversation(), userId);
    }

    /** Removes another member (admins only) or lets a member leave (targetId == userId). */
    public void removeMember(Long userId, Long conversationId, Long targetId) {
        String actor = users.findById(userId).map(User::getName).orElse("Someone");
        String targetName = users.findById(targetId).map(User::getName).orElse("A member");
        boolean self = userId.equals(targetId);

        Change change = tx.execute(s -> {
            Conversation c = lock(conversationId);
            if (c.getType() != ConversationType.GROUP) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Direct chats cannot be changed");
            }
            Member me = members.findByConversationIdAndUserId(conversationId, userId)
                    .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "You are not a member of this group"));
            if (!self && me.getRole() != MemberRole.ADMIN) {
                throw new ApiException(HttpStatus.FORBIDDEN, "Only group admins can remove members");
            }
            Member target = members.findByConversationIdAndUserId(conversationId, targetId)
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "That user is not in this group"));
            members.delete(target);

            List<Member> rest = members.findByConversationId(conversationId);
            if (!rest.isEmpty() && rest.stream().noneMatch(m -> m.getRole() == MemberRole.ADMIN)) {
                // the last admin left: promote the longest-standing member so the group is never unmanaged
                rest.stream().min(Comparator.comparing(Member::getJoinedAt)).ifPresent(m -> {
                    m.setRole(MemberRole.ADMIN);
                    members.save(m);
                });
            }
            Message sys = rest.isEmpty() ? null : writer.append(c, 0,
                    self ? targetName + " left" : actor + " removed " + targetName, MessageType.SYSTEM, "sys-" + UUID.randomUUID());
            return new Change(c, sys, List.of());
        });
        events.sendToUser(targetId, "conversation_removed", Map.of("conversationId", conversationId));
        if (change.systemMessage() != null) {
            announce(change);
        }
    }

    public void mute(Long userId, Long conversationId, boolean muted) {
        Member m = requireMember(conversationId, userId);
        m.setMuted(muted);
        members.save(m);
    }

    // ---------------- helpers ----------------
    /** Tell everybody currently in the group about the system message and the updated member list. */
    private void announce(Change change) {
        events.sendToConversation(change.conversation().getId(), "message", mapper.message(change.systemMessage(), "System"));
        pushConversation(change.conversation());
    }

    private void pushConversation(Conversation c) {
        for (Member m : members.findByConversationId(c.getId())) {
            events.sendToUser(m.getUserId(), "conversation", mapper.conversation(c, m.getUserId()));
        }
    }

    private Member newMember(Long conversationId, Long userId, MemberRole role) {
        return Member.builder().conversationId(conversationId).userId(userId).role(role).joinedAt(Instant.now()).build();
    }

    private Conversation find(Long id) {
        return conversations.findById(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Conversation not found"));
    }

    private Conversation lock(Long id) {
        return conversations.findByIdForUpdate(id)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Conversation not found"));
    }

    private Member requireMember(Long conversationId, Long userId) {
        return members.findByConversationIdAndUserId(conversationId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "You are not a member of this conversation"));
    }

    private void requireGroupAdmin(Conversation c, Long userId) {
        if (c.getType() != ConversationType.GROUP) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Direct chats cannot be changed");
        }
        Member me = requireMember(c.getId(), userId);
        if (me.getRole() != MemberRole.ADMIN) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only group admins can do that");
        }
    }
}
