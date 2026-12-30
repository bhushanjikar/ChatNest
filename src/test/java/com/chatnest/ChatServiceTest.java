package com.chatnest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

import com.chatnest.dto.Dtos.MessageDto;
import com.chatnest.dto.Dtos.ReceiptEvent;
import com.chatnest.dto.Dtos.SendRequest;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Conversation;
import com.chatnest.model.ConversationType;
import com.chatnest.model.Member;
import com.chatnest.model.MemberRole;
import com.chatnest.model.Message;
import com.chatnest.model.MessageType;
import com.chatnest.model.Role;
import com.chatnest.model.User;
import com.chatnest.repository.BlockRepository;
import com.chatnest.repository.ConversationRepository;
import com.chatnest.repository.MemberRepository;
import com.chatnest.repository.MessageRepository;
import com.chatnest.repository.UserRepository;
import com.chatnest.service.ChatService;
import com.chatnest.service.DtoMapper;
import com.chatnest.service.EventService;
import com.chatnest.service.MessageWriter;
import com.chatnest.service.NotificationService;
import com.chatnest.service.PresenceService;
import com.chatnest.service.RateLimiter;

@ExtendWith(MockitoExtension.class)
class ChatServiceTest {

    @Mock ConversationRepository conversations;
    @Mock MemberRepository members;
    @Mock MessageRepository messages;
    @Mock UserRepository users;
    @Mock BlockRepository blocks;
    @Mock MessageWriter writer;
    @Mock DtoMapper mapper;
    @Mock EventService events;
    @Mock PresenceService presence;
    @Mock RateLimiter limiter;
    @Mock NotificationService notifications;
    @Mock TransactionTemplate tx;
    @InjectMocks ChatService service;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(service, "maxLength", 2000);
        ReflectionTestUtils.setField(service, "rateMax", 20);
        ReflectionTestUtils.setField(service, "rateWindowMs", 10_000L);
        // run "transactions" inline
        lenient().when(tx.execute(any())).thenAnswer(inv -> ((TransactionCallback<?>) inv.getArgument(0)).doInTransaction(null));
        lenient().when(limiter.allow(anyLong(), anyInt(), anyLong())).thenReturn(true);
    }

    private Conversation conv(ConversationType type) {
        return Conversation.builder().id(1L).type(type).name("Team").lastSeq(4).build();
    }

    private Member member(long userId) {
        return Member.builder().id(userId).conversationId(1L).userId(userId).role(MemberRole.MEMBER).build();
    }

    private User user(long id, String name) {
        return User.builder().id(id).name(name).email(name.toLowerCase() + "@x.com").role(Role.USER).build();
    }

    private Message stored(long id, long senderId, long seq, String text) {
        return Message.builder().id(id).conversationId(1L).clientId("c-1").senderId(senderId).seq(seq)
                .content(text).type(MessageType.TEXT).build();
    }

    // ---------------------------------------------------------------- sending
    @Test
    void sendStoresWithNextSequenceBroadcastsAndNotifiesOfflineMembers() {
        Conversation c = conv(ConversationType.GROUP);
        Member sender = member(1), offline = member(2);
        Message saved = stored(10, 1, 5, "hi");
        MessageDto dto = new MessageDto(10L, 1L, "c-1", 1L, "Asha", 5, "hi", "TEXT", false, false, null);
        when(users.findById(1L)).thenReturn(Optional.of(user(1, "Asha")));
        when(conversations.findByIdForUpdate(1L)).thenReturn(Optional.of(c));
        when(members.findByConversationId(1L)).thenReturn(List.of(sender, offline));
        when(messages.findByConversationIdAndClientId(1L, "c-1")).thenReturn(Optional.empty());
        when(writer.append(c, 1L, "hi", MessageType.TEXT, "c-1")).thenReturn(saved);
        when(mapper.message(saved, "Asha")).thenReturn(dto);
        when(presence.isOnline(2L)).thenReturn(false);

        service.send(1L, new SendRequest(1L, "c-1", "  hi  "));

        verify(events).sendToUser(1L, "message", dto);   // sender gets its own message back = acknowledgement
        verify(events).sendToUser(2L, "message", dto);
        verify(notifications).onOfflineMessage(2L, c, saved, "Asha");
        verify(notifications).markConversationSeen(1L, 1L);   // sending clears the sender's own pending notifications
        assertEquals(5, sender.getLastReadSeq());
        assertEquals(5, sender.getLastDeliveredSeq());
    }

    @Test
    void onlineRecipientGetsAnImmediateDeliveredReceiptAndNoNotification() {
        Conversation c = conv(ConversationType.DIRECT);
        Member sender = member(1), online = member(2);
        Message saved = stored(10, 1, 5, "hi");
        when(users.findById(1L)).thenReturn(Optional.of(user(1, "Asha")));
        when(conversations.findByIdForUpdate(1L)).thenReturn(Optional.of(c));
        when(members.findByConversationId(1L)).thenReturn(List.of(sender, online));
        when(messages.findByConversationIdAndClientId(1L, "c-1")).thenReturn(Optional.empty());
        when(writer.append(c, 1L, "hi", MessageType.TEXT, "c-1")).thenReturn(saved);
        when(presence.isOnline(2L)).thenReturn(true);
        when(members.bumpDelivered(1L, 2L, 5L)).thenReturn(1);

        service.send(1L, new SendRequest(1L, "c-1", "hi"));

        verify(events).sendToUser(eq(1L), eq("receipt"), any(ReceiptEvent.class));
        verify(notifications, never()).onOfflineMessage(any(), any(), any(), any());
    }

    @Test
    void retryWithTheSameClientIdDoesNotCreateADuplicate() {
        Conversation c = conv(ConversationType.GROUP);
        Member sender = member(1), other = member(2);
        Message existing = stored(10, 1, 5, "hi");
        when(users.findById(1L)).thenReturn(Optional.of(user(1, "Asha")));
        when(conversations.findByIdForUpdate(1L)).thenReturn(Optional.of(c));
        when(members.findByConversationId(1L)).thenReturn(List.of(sender, other));
        when(messages.findByConversationIdAndClientId(1L, "c-1")).thenReturn(Optional.of(existing));

        service.send(1L, new SendRequest(1L, "c-1", "hi"));

        verifyNoInteractions(writer, notifications);
        verify(events, times(2)).sendToUser(anyLong(), eq("message"), any());   // re-ack only
    }

    @Test
    void nonMembersCannotSend() {
        when(users.findById(1L)).thenReturn(Optional.of(user(1, "Asha")));
        when(conversations.findByIdForUpdate(1L)).thenReturn(Optional.of(conv(ConversationType.GROUP)));
        when(members.findByConversationId(1L)).thenReturn(List.of(member(2), member(3)));

        ApiException ex = assertThrows(ApiException.class, () -> service.send(1L, new SendRequest(1L, "c-1", "hi")));

        assertEquals(HttpStatus.FORBIDDEN, ex.getStatus());
        verifyNoInteractions(writer);
    }

    @Test
    void blockedUsersCannotMessageInADirectChat() {
        when(users.findById(1L)).thenReturn(Optional.of(user(1, "Asha")));
        when(conversations.findByIdForUpdate(1L)).thenReturn(Optional.of(conv(ConversationType.DIRECT)));
        when(members.findByConversationId(1L)).thenReturn(List.of(member(1), member(2)));
        when(messages.findByConversationIdAndClientId(1L, "c-1")).thenReturn(Optional.empty());
        when(blocks.existsByBlockerIdAndBlockedId(2L, 1L)).thenReturn(true);

        ApiException ex = assertThrows(ApiException.class, () -> service.send(1L, new SendRequest(1L, "c-1", "hi")));

        assertEquals(HttpStatus.FORBIDDEN, ex.getStatus());
        verifyNoInteractions(writer);
    }

    @Test
    void emptyAndOversizedMessagesAreRejected() {
        assertEquals(HttpStatus.BAD_REQUEST,
                assertThrows(ApiException.class, () -> service.send(1L, new SendRequest(1L, "c-1", "   "))).getStatus());
        assertEquals(HttpStatus.BAD_REQUEST,
                assertThrows(ApiException.class, () -> service.send(1L, new SendRequest(1L, "c-1", "x".repeat(2001)))).getStatus());
        assertEquals(HttpStatus.BAD_REQUEST,
                assertThrows(ApiException.class, () -> service.send(1L, new SendRequest(1L, " ", "hello"))).getStatus());
    }

    @Test
    void tooManyMessagesAreRateLimited() {
        when(limiter.allow(anyLong(), anyInt(), anyLong())).thenReturn(false);

        ApiException ex = assertThrows(ApiException.class, () -> service.send(1L, new SendRequest(1L, "c-1", "hi")));

        assertEquals(HttpStatus.TOO_MANY_REQUESTS, ex.getStatus());
        verifyNoInteractions(writer);
    }

    // ---------------------------------------------------------------- edit / delete
    @Test
    void onlyTheAuthorCanEditAMessage() {
        when(messages.findById(10L)).thenReturn(Optional.of(stored(10, 2, 3, "hello")));

        ApiException ex = assertThrows(ApiException.class, () -> service.edit(1L, 10L, "changed"));

        assertEquals(HttpStatus.FORBIDDEN, ex.getStatus());
    }

    @Test
    void groupAdminCanDeleteSomeoneElsesMessageAndTheTextIsRemoved() {
        Message msg = stored(10, 2, 3, "secret");
        Member admin = member(1);
        admin.setRole(MemberRole.ADMIN);
        when(messages.findById(10L)).thenReturn(Optional.of(msg));
        when(conversations.findById(1L)).thenReturn(Optional.of(conv(ConversationType.GROUP)));
        when(members.findByConversationIdAndUserId(1L, 1L)).thenReturn(Optional.of(admin));
        when(messages.save(msg)).thenReturn(msg);

        service.delete(1L, false, 10L);

        assertTrue(msg.isDeleted());
        assertEquals("", msg.getContent());
        verify(events).sendToConversation(eq(1L), eq("message_deleted"), any());
    }

    @Test
    void regularMembersCannotDeleteOthersMessages() {
        Message msg = stored(10, 2, 3, "hello");
        when(messages.findById(10L)).thenReturn(Optional.of(msg));
        when(conversations.findById(1L)).thenReturn(Optional.of(conv(ConversationType.GROUP)));
        when(members.findByConversationIdAndUserId(1L, 1L)).thenReturn(Optional.of(member(1)));

        ApiException ex = assertThrows(ApiException.class, () -> service.delete(1L, false, 10L));

        assertEquals(HttpStatus.FORBIDDEN, ex.getStatus());
        assertEquals("hello", msg.getContent());
    }
}
