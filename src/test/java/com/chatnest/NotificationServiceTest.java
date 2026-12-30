package com.chatnest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import com.chatnest.model.Conversation;
import com.chatnest.model.ConversationType;
import com.chatnest.model.Member;
import com.chatnest.model.MemberRole;
import com.chatnest.model.Message;
import com.chatnest.model.MessageType;
import com.chatnest.model.Notification;
import com.chatnest.model.Role;
import com.chatnest.model.User;
import com.chatnest.repository.MemberRepository;
import com.chatnest.repository.NotificationRepository;
import com.chatnest.repository.UserRepository;
import com.chatnest.service.DtoMapper;
import com.chatnest.service.EmailService;
import com.chatnest.service.EventService;
import com.chatnest.service.NotificationService;
import com.chatnest.service.PresenceService;

@ExtendWith(MockitoExtension.class)
class NotificationServiceTest {

    @Mock NotificationRepository notifRepo;
    @Mock MemberRepository members;
    @Mock UserRepository users;
    @Mock EmailService email;
    @Mock EventService events;
    @Mock PresenceService presence;
    @Mock DtoMapper mapper;
    @InjectMocks NotificationService service;

    private Notification due;
    private Member member;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(service, "delayMinutes", 2L);
        ReflectionTestUtils.setField(service, "throttleMinutes", 15L);

        due = new Notification();
        due.setId(1L);
        due.setUserId(2L);
        due.setType("MESSAGE");
        due.setTitle("Asha");
        due.setBody("hello there");
        due.setConversationId(1L);
        due.setMessageSeq(5L);
        due.setRepeatCount(1);
        due.setEmailPending(true);
        due.setCreatedAt(Instant.now().minusSeconds(600));

        member = Member.builder().conversationId(1L).userId(2L).role(MemberRole.MEMBER).lastReadSeq(3).build();
        lenient().when(notifRepo.findByEmailPendingTrueAndCreatedAtBefore(any())).thenReturn(List.of(due));
        lenient().when(members.findByConversationIdAndUserId(1L, 2L)).thenReturn(Optional.of(member));
        lenient().when(presence.isOnline(2L)).thenReturn(false);
        lenient().when(users.findById(2L)).thenReturn(Optional.of(
                User.builder().id(2L).name("Diya").email("diya@x.com").role(Role.USER).build()));
    }

    @Test
    void emailsOnceWhenTheMessageIsStillUnreadAndTheUserIsOffline() {
        service.sendDueEmails();

        verify(email).send(eq("diya@x.com"), contains("New message from Asha"), anyString());
        verify(members).save(member);
        assertNotNull(member.getLastEmailAt());
        assertFalse(due.isEmailPending());
    }

    @Test
    void noEmailWhenTheMessageWasReadInTheMeantime() {
        member.setLastReadSeq(5);

        service.sendDueEmails();

        verify(email, never()).send(any(), any(), any());
        assertFalse(due.isEmailPending());
    }

    @Test
    void noEmailWhenTheConversationIsMuted() {
        member.setMuted(true);

        service.sendDueEmails();

        verify(email, never()).send(any(), any(), any());
    }

    @Test
    void noSecondEmailWithinTheThrottleWindow() {
        member.setLastEmailAt(Instant.now().minusSeconds(60));

        service.sendDueEmails();

        verify(email, never()).send(any(), any(), any());
        assertFalse(due.isEmailPending());
    }

    @Test
    void noEmailWhenTheUserIsOnlineAgain() {
        when(presence.isOnline(2L)).thenReturn(true);

        service.sendDueEmails();

        verify(email, never()).send(any(), any(), any());
    }

    @Test
    void severalOfflineMessagesInOneChatAreMergedIntoOneNotification() {
        Notification existing = new Notification();
        existing.setUserId(2L);
        existing.setRepeatCount(1);
        Conversation conv = Conversation.builder().id(1L).type(ConversationType.DIRECT).build();
        Message msg = Message.builder().id(11L).seq(6).content("second message").type(MessageType.TEXT).build();
        when(notifRepo.findFirstByUserIdAndConversationIdAndTypeAndSeenFalseOrderByCreatedAtDesc(2L, 1L, "MESSAGE"))
                .thenReturn(Optional.of(existing));
        when(notifRepo.save(any(Notification.class))).thenAnswer(inv -> inv.getArgument(0));

        service.onOfflineMessage(2L, conv, msg, "Asha");

        assertEquals(2, existing.getRepeatCount());
        assertEquals(6L, existing.getMessageSeq());
        verify(events).sendToUser(eq(2L), eq("notification"), any());
    }
}
