package com.chatnest.service;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;

import com.chatnest.dto.Dtos.ConversationDto;
import com.chatnest.dto.Dtos.MemberDto;
import com.chatnest.dto.Dtos.MessageDto;
import com.chatnest.dto.Dtos.NotificationDto;
import com.chatnest.dto.Dtos.UserDto;
import com.chatnest.model.Conversation;
import com.chatnest.model.Member;
import com.chatnest.model.Message;
import com.chatnest.model.MessageType;
import com.chatnest.model.Notification;
import com.chatnest.model.User;
import com.chatnest.repository.MemberRepository;
import com.chatnest.repository.MessageRepository;
import com.chatnest.repository.UserRepository;

import lombok.RequiredArgsConstructor;

@Component
@RequiredArgsConstructor
public class DtoMapper {
    private final MemberRepository members;
    private final MessageRepository messages;
    private final UserRepository users;
    private final PresenceService presence;

    public UserDto user(User u) {
        return new UserDto(u.getId(), u.getName(), u.getEmail(), u.getRole().name(), u.getStatusMessage(),
                presence.isOnline(u.getId()), u.getLastSeen());
    }

    public MessageDto message(Message m, String senderName) {
        boolean deleted = m.isDeleted();
        return new MessageDto(m.getId(), m.getConversationId(), m.getClientId(), m.getSenderId(), senderName,
                m.getSeq(), deleted ? "" : m.getContent(), m.getType().name(), m.isEdited(), deleted, m.getCreatedAt());
    }

    public MessageDto message(Message m) {
        String name = m.getSenderId() == 0 ? "System"
                : users.findById(m.getSenderId()).map(User::getName).orElse("Unknown");
        return message(m, name);
    }

    public NotificationDto notification(Notification n) {
        return new NotificationDto(n.getId(), n.getType(), n.getTitle(), n.getBody(), n.getConversationId(),
                n.getRepeatCount(), n.isSeen(), n.getCreatedAt());
    }

    public ConversationDto conversation(Conversation c, Long viewerId) {
        List<Member> ms = members.findByConversationId(c.getId());
        Map<Long, User> byId = users.findAllById(ms.stream().map(Member::getUserId).toList()).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));
        Member mine = ms.stream().filter(m -> m.getUserId().equals(viewerId)).findFirst().orElse(null);
        long unread = mine == null ? 0
                : messages.countByConversationIdAndSeqGreaterThanAndSenderIdNotAndTypeAndDeletedFalse(
                        c.getId(), mine.getLastReadSeq(), viewerId, MessageType.TEXT);
        MessageDto last = messages.findTopByConversationIdOrderBySeqDesc(c.getId())
                .map(m -> message(m, m.getSenderId() == 0 ? "System"
                        : byId.containsKey(m.getSenderId()) ? byId.get(m.getSenderId()).getName() : "Former member"))
                .orElse(null);
        List<MemberDto> memberDtos = ms.stream().filter(m -> byId.containsKey(m.getUserId())).map(m -> {
            User u = byId.get(m.getUserId());
            return new MemberDto(u.getId(), u.getName(), m.getRole().name(), m.getLastReadSeq(),
                    m.getLastDeliveredSeq(), presence.isOnline(u.getId()), u.getLastSeen());
        }).toList();
        return new ConversationDto(c.getId(), c.getType().name(), c.getName(), c.getCreatedBy(), c.getLastSeq(), last,
                unread, mine != null && mine.isMuted(), mine == null ? null : mine.getRole().name(), memberDtos,
                c.getUpdatedAt());
    }
}
