package com.chatnest.service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import com.chatnest.dto.Dtos.MessageDto;
import com.chatnest.dto.Dtos.PresenceEvent;
import com.chatnest.dto.Dtos.ReceiptEvent;
import com.chatnest.dto.Dtos.SendRequest;
import com.chatnest.dto.Dtos.TypingEvent;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Conversation;
import com.chatnest.model.ConversationType;
import com.chatnest.model.Member;
import com.chatnest.model.MemberRole;
import com.chatnest.model.Message;
import com.chatnest.model.MessageType;
import com.chatnest.model.User;
import com.chatnest.repository.BlockRepository;
import com.chatnest.repository.ConversationRepository;
import com.chatnest.repository.MemberRepository;
import com.chatnest.repository.MessageRepository;
import com.chatnest.repository.UserRepository;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * The messaging engine.
 *
 * Sending is "save first, then broadcast":
 *   1. validate + rate limit,
 *   2. in ONE transaction: lock the conversation row, check membership/blocks, drop duplicates (same clientId),
 *      assign the next sequence number and store the message,
 *   3. after commit: push the message to every member, mark it delivered for members that are online,
 *      and create offline notifications for the others.
 * A message that was acknowledged to the sender is therefore never lost, and a client that retries after a
 * network drop (same clientId) can never create a duplicate.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ChatService {
    private final ConversationRepository conversations;
    private final MemberRepository members;
    private final MessageRepository messages;
    private final UserRepository users;
    private final BlockRepository blocks;
    private final MessageWriter writer;
    private final DtoMapper mapper;
    private final EventService events;
    private final PresenceService presence;
    private final RateLimiter limiter;
    private final NotificationService notifications;
    private final TransactionTemplate tx;

    @Value("${app.chat.max-length:2000}")
    private int maxLength;

    @Value("${app.chat.rate-limit:20}")
    private int rateMax;

    @Value("${app.chat.rate-window-ms:10000}")
    private long rateWindowMs;

    private record SendResult(Conversation conversation, Message message, List<Member> members, boolean duplicate) {}

    // ------------------------------------------------------------------ sending
    public void send(long userId, SendRequest req) {
        if (req == null || req.conversationId() == null) {
            throw bad("conversationId is required");
        }
        String clientId = req.clientId() == null ? "" : req.clientId().trim();
        if (clientId.isEmpty() || clientId.length() > 64) {
            throw bad("clientId is required (max 64 characters)");
        }
        String content = validContent(req.content());
        if (!limiter.allow(userId, rateMax, rateWindowMs)) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "You are sending messages too fast, please slow down");
        }
        SendResult result = tx.execute(s -> persist(userId, req.conversationId(), clientId, content));
        deliver(result, userId);
    }

    private SendResult persist(long userId, Long conversationId, String clientId, String content) {
        User sender = users.findById(userId).orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Unknown user"));
        if (sender.isBanned()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "This account has been suspended");
        }
        Conversation conv = conversations.findByIdForUpdate(conversationId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Conversation not found"));
        List<Member> ms = members.findByConversationId(conversationId);
        Member me = ms.stream().filter(m -> m.getUserId().equals(userId)).findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "You are not a member of this conversation"));

        Optional<Message> duplicate = messages.findByConversationIdAndClientId(conversationId, clientId);
        if (duplicate.isPresent()) {
            return new SendResult(conv, duplicate.get(), ms, true);
        }
        if (conv.getType() == ConversationType.DIRECT) {
            for (Member other : ms) {
                if (other.getUserId().equals(userId)) continue;
                if (blocks.existsByBlockerIdAndBlockedId(other.getUserId(), userId)) {
                    throw new ApiException(HttpStatus.FORBIDDEN, "You can't send messages to this user");
                }
                if (blocks.existsByBlockerIdAndBlockedId(userId, other.getUserId())) {
                    throw new ApiException(HttpStatus.FORBIDDEN, "Unblock this user to send messages");
                }
            }
        }
        Message msg = writer.append(conv, userId, content, MessageType.TEXT, clientId);
        me.setLastReadSeq(msg.getSeq());       // your own message is read by you...
        me.setLastDeliveredSeq(msg.getSeq());  // ...and delivered to you
        members.save(me);
        return new SendResult(conv, msg, ms, false);
    }

    private void deliver(SendResult r, long senderId) {
        String senderName = users.findById(senderId).map(User::getName).orElse("Unknown");
        MessageDto dto = mapper.message(r.message(), senderName);
        for (Member m : r.members()) {
            events.sendToUser(m.getUserId(), "message", dto);   // the sender gets it too: that is the acknowledgement
        }
        if (r.duplicate()) {
            return;
        }
        // replying means you have seen the chat: its pending notifications (and emails) are obsolete
        notifications.markConversationSeen(senderId, r.conversation().getId());
        for (Member m : r.members()) {
            if (m.getUserId().equals(senderId)) continue;
            if (presence.isOnline(m.getUserId())) {
                markDelivered(r.conversation().getId(), m.getUserId(), r.message().getSeq(), r.members());
            } else if (!m.isMuted()) {
                notifications.onOfflineMessage(m.getUserId(), r.conversation(), r.message(), senderName);
            }
        }
    }

    // ------------------------------------------------------------------ receipts, typing
    /** Client confirms it received messages up to a sequence number (used for catch-up after reconnect). */
    public void ack(long userId, Long conversationId, Long upToSeq) {
        Conversation c = conversationOrFail(conversationId);
        requireMember(conversationId, userId);
        markDelivered(conversationId, userId, clamp(upToSeq, c), members.findByConversationId(conversationId));
    }

    public void read(long userId, Long conversationId, Long upToSeq) {
        Conversation c = conversationOrFail(conversationId);
        requireMember(conversationId, userId);
        long seq = clamp(upToSeq, c);
        members.bumpDelivered(conversationId, userId, seq);
        int changed = members.bumpRead(conversationId, userId, seq);
        notifications.markConversationSeen(userId, conversationId);
        if (changed > 0) {
            ReceiptEvent ev = new ReceiptEvent(conversationId, userId, "READ", seq);
            for (Member m : members.findByConversationId(conversationId)) {
                events.sendToUser(m.getUserId(), "receipt", ev);
            }
        }
    }

    public void typing(long userId, Long conversationId, boolean typing) {
        requireMember(conversationId, userId);
        String name = users.findById(userId).map(User::getName).orElse("Someone");
        TypingEvent ev = new TypingEvent(conversationId, userId, name, typing);
        for (Member m : members.findByConversationId(conversationId)) {
            if (!m.getUserId().equals(userId)) {
                events.sendToUser(m.getUserId(), "typing", ev);
            }
        }
    }

    private void markDelivered(Long conversationId, Long userId, long seq, List<Member> notify) {
        int changed = members.bumpDelivered(conversationId, userId, seq);
        if (changed > 0) {
            ReceiptEvent ev = new ReceiptEvent(conversationId, userId, "DELIVERED", seq);
            for (Member m : notify) {
                events.sendToUser(m.getUserId(), "receipt", ev);
            }
        }
    }

    // ------------------------------------------------------------------ history
    /**
     * Cursor pagination by sequence number.
     *  - no cursor: the latest messages,
     *  - before=N: older messages (scrolling up),
     *  - after=N: everything newer than N (catch-up after a reconnect), oldest first.
     * The result is always ordered oldest -> newest.
     */
    public List<MessageDto> history(long userId, Long conversationId, Long before, Long after, Integer limit) {
        requireMember(conversationId, userId);
        int size = limit == null ? 30 : Math.max(1, Math.min(limit, 100));
        List<Message> page;
        if (after != null) {
            page = messages.findByConversationIdAndSeqGreaterThanOrderBySeqAsc(conversationId, after, PageRequest.of(0, size));
        } else {
            List<Message> newestFirst = before != null
                    ? messages.findByConversationIdAndSeqLessThanOrderBySeqDesc(conversationId, before, PageRequest.of(0, size))
                    : messages.findByConversationIdOrderBySeqDesc(conversationId, PageRequest.of(0, size));
            page = new ArrayList<Message>(newestFirst);
            Collections.reverse(page);
        }
        return page.stream().map(mapper::message).toList();
    }

    // ------------------------------------------------------------------ edit / delete
    public MessageDto edit(long userId, Long messageId, String content) {
        String text = validContent(content);
        Message m = tx.execute(s -> {
            Message msg = messages.findById(messageId)
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Message not found"));
            if (!msg.getSenderId().equals(userId)) {
                throw new ApiException(HttpStatus.FORBIDDEN, "You can only edit your own messages");
            }
            if (msg.getType() != MessageType.TEXT || msg.isDeleted()) {
                throw bad("This message cannot be edited");
            }
            msg.setContent(text);
            msg.setEdited(true);
            return messages.save(msg);
        });
        MessageDto dto = mapper.message(m);
        events.sendToConversation(m.getConversationId(), "message_updated", dto);
        return dto;
    }

    public void delete(long userId, boolean platformAdmin, Long messageId) {
        Message m = tx.execute(s -> {
            Message msg = messages.findById(messageId)
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Message not found"));
            boolean own = msg.getSenderId().equals(userId);
            boolean groupAdmin = conversations.findById(msg.getConversationId())
                    .filter(c -> c.getType() == ConversationType.GROUP)
                    .flatMap(c -> members.findByConversationIdAndUserId(c.getId(), userId))
                    .map(mem -> mem.getRole() == MemberRole.ADMIN).orElse(false);
            if (!own && !groupAdmin && !platformAdmin) {
                throw new ApiException(HttpStatus.FORBIDDEN, "You cannot delete this message");
            }
            if (msg.getType() != MessageType.TEXT) {
                throw bad("System messages cannot be deleted");
            }
            msg.setDeleted(true);
            msg.setContent("");   // privacy: the text is really removed, not just hidden
            return messages.save(msg);
        });
        events.sendToConversation(m.getConversationId(), "message_deleted", mapper.message(m));
    }

    // ------------------------------------------------------------------ presence
    /** First session of a user opened: deliver what they missed and tell their contacts. */
    public void userOnline(long userId) {
        for (Member m : members.findByUserId(userId)) {
            conversations.findById(m.getConversationId()).ifPresent(c -> {
                if (c.getLastSeq() > m.getLastDeliveredSeq()) {
                    markDelivered(c.getId(), userId, c.getLastSeq(), members.findByConversationId(c.getId()));
                }
            });
        }
        broadcastPresence(userId, true, null);
    }

    /** Last session closed. */
    public void userOffline(long userId) {
        Instant now = Instant.now();
        users.findById(userId).ifPresent(u -> {
            u.setLastSeen(now);
            users.save(u);
        });
        broadcastPresence(userId, false, now);
    }

    private void broadcastPresence(long userId, boolean online, Instant lastSeen) {
        PresenceEvent ev = new PresenceEvent(userId, online, lastSeen);
        for (Long contactId : members.findContactIds(userId)) {
            events.sendToUser(contactId, "presence", ev);
        }
    }

    // ------------------------------------------------------------------ helpers
    private String validContent(String raw) {
        String content = raw == null ? "" : raw.trim();
        if (content.isEmpty()) {
            throw bad("Message cannot be empty");
        }
        if (content.length() > maxLength) {
            throw bad("Message is too long (max " + maxLength + " characters)");
        }
        return content;
    }

    private long clamp(Long upToSeq, Conversation c) {
        long seq = upToSeq == null ? c.getLastSeq() : upToSeq;
        return Math.max(0, Math.min(seq, c.getLastSeq()));
    }

    private Conversation conversationOrFail(Long id) {
        return conversations.findById(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Conversation not found"));
    }

    private Member requireMember(Long conversationId, Long userId) {
        return members.findByConversationIdAndUserId(conversationId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "You are not a member of this conversation"));
    }

    private ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }
}
