package com.chatnest.service;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import com.chatnest.dto.Dtos.NotificationDto;
import com.chatnest.model.Conversation;
import com.chatnest.model.ConversationType;
import com.chatnest.model.Member;
import com.chatnest.model.Message;
import com.chatnest.model.Notification;
import com.chatnest.model.User;
import com.chatnest.repository.MemberRepository;
import com.chatnest.repository.NotificationRepository;
import com.chatnest.repository.UserRepository;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * In-app notification feed plus the offline email fallback:
 *  - a message for an offline user creates (or merges into) an unseen feed entry,
 *  - after a delay, if the message is STILL unread and the user is offline, one email is sent,
 *    at most one per conversation per throttle window, never for muted chats.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class NotificationService {
    private final NotificationRepository notifications;
    private final MemberRepository members;
    private final UserRepository users;
    private final EmailService email;
    private final EventService events;
    private final PresenceService presence;
    private final DtoMapper mapper;

    @Value("${app.notifications.email-delay-minutes:2}")
    private long delayMinutes;

    @Value("${app.notifications.email-throttle-minutes:15}")
    private long throttleMinutes;

    public void onOfflineMessage(Long userId, Conversation conv, Message msg, String senderName) {
        boolean group = conv.getType() == ConversationType.GROUP;
        String title = group ? conv.getName() : senderName;
        String body = (group ? senderName + ": " : "") + preview(msg.getContent());

        Optional<Notification> existing = notifications
                .findFirstByUserIdAndConversationIdAndTypeAndSeenFalseOrderByCreatedAtDesc(userId, conv.getId(), "MESSAGE");
        Notification n;
        if (existing.isPresent()) {
            n = existing.get();
            n.setRepeatCount(n.getRepeatCount() + 1);
            n.setBody(body);
            n.setMessageSeq(msg.getSeq());
            n.setCreatedAt(Instant.now());
        } else {
            n = new Notification();
            n.setUserId(userId);
            n.setType("MESSAGE");
            n.setTitle(title);
            n.setBody(body);
            n.setConversationId(conv.getId());
            n.setMessageSeq(msg.getSeq());
            n.setRepeatCount(1);
            n.setCreatedAt(Instant.now());
        }
        n.setEmailPending(true);
        n = notifications.save(n);
        events.sendToUser(userId, "notification", mapper.notification(n));
    }

    /** Generic notification (group invites, integrations ...). Pushed live if the user is online. */
    public NotificationDto create(Long userId, String type, String title, String body, Long conversationId) {
        Notification n = new Notification();
        n.setUserId(userId);
        n.setType(type == null || type.isBlank() ? "SYSTEM" : type.toUpperCase());
        n.setTitle(title);
        n.setBody(body);
        n.setConversationId(conversationId);
        n.setRepeatCount(1);
        n.setCreatedAt(Instant.now());
        n = notifications.save(n);
        NotificationDto dto = mapper.notification(n);
        events.sendToUser(userId, "notification", dto);
        return dto;
    }

    public List<NotificationDto> feed(Long userId) {
        return notifications.findTop50ByUserIdOrderByCreatedAtDesc(userId).stream().map(mapper::notification).toList();
    }

    public void markAllSeen(Long userId) {
        notifications.markAllSeen(userId);
    }

    public void markConversationSeen(Long userId, Long conversationId) {
        notifications.markConversationSeen(userId, conversationId);
    }

    @Scheduled(fixedDelayString = "${app.notifications.email-check-ms:30000}")
    public void sendDueEmails() {
        try {
            Instant cutoff = Instant.now().minus(Duration.ofMinutes(delayMinutes));
            for (Notification n : notifications.findByEmailPendingTrueAndCreatedAtBefore(cutoff)) {
                processDue(n);
            }
        } catch (Exception e) {
            log.warn("Email job failed: {}", e.toString());
        }
    }

    private void processDue(Notification n) {
        n.setEmailPending(false); // decided once: either we send now or we never will for this entry
        Member member = members.findByConversationIdAndUserId(n.getConversationId(), n.getUserId()).orElse(null);
        boolean stillUnread = member != null && n.getMessageSeq() != null && member.getLastReadSeq() < n.getMessageSeq();
        boolean throttled = member != null && member.getLastEmailAt() != null
                && member.getLastEmailAt().isAfter(Instant.now().minus(Duration.ofMinutes(throttleMinutes)));

        if (stillUnread && !member.isMuted() && !throttled && !presence.isOnline(n.getUserId())) {
            User user = users.findById(n.getUserId()).orElse(null);
            if (user != null) {
                String subject = n.getRepeatCount() > 1
                        ? n.getRepeatCount() + " new messages in " + n.getTitle()
                        : "New message from " + n.getTitle();
                email.send(user.getEmail(), subject, n.getBody() + "\n\nOpen ChatNest to reply.");
                member.setLastEmailAt(Instant.now());
                members.save(member);
            }
        }
        notifications.save(n);
    }

    private String preview(String text) {
        String t = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        return t.length() > 80 ? t.substring(0, 77) + "..." : t;
    }
}
