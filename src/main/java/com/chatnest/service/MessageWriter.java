package com.chatnest.service;

import java.time.Instant;

import org.springframework.stereotype.Component;

import com.chatnest.model.Conversation;
import com.chatnest.model.Message;
import com.chatnest.model.MessageType;
import com.chatnest.repository.ConversationRepository;
import com.chatnest.repository.MessageRepository;

import lombok.RequiredArgsConstructor;

/** Appends a message with the next sequence number. The conversation row MUST be locked by the caller. */
@Component
@RequiredArgsConstructor
public class MessageWriter {
    private final ConversationRepository conversations;
    private final MessageRepository messages;

    public Message append(Conversation conversation, long senderId, String content, MessageType type, String clientId) {
        long seq = conversation.getLastSeq() + 1;
        conversation.setLastSeq(seq);
        conversation.setUpdatedAt(Instant.now());
        conversations.save(conversation);

        Message m = new Message();
        m.setConversationId(conversation.getId());
        m.setClientId(clientId);
        m.setSenderId(senderId);
        m.setSeq(seq);
        m.setContent(content);
        m.setType(type);
        m.setCreatedAt(Instant.now());
        return messages.save(m);
    }
}
