package com.chatnest.service;

import java.util.HashMap;
import java.util.Map;

import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import com.chatnest.model.Member;
import com.chatnest.repository.MemberRepository;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Single place that pushes data to connected clients. Every event is an envelope {type, data} sent to the
 * user's private queue. To scale beyond one server instance, replace the transport here only.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class EventService {
    private final SimpMessagingTemplate template;
    private final MemberRepository members;

    public void sendToUser(long userId, String type, Object data) {
        try {
            Map<String, Object> envelope = new HashMap<>();
            envelope.put("type", type);
            envelope.put("data", data);
            template.convertAndSendToUser(String.valueOf(userId), "/queue/events", envelope);
        } catch (Exception e) {
            log.warn("Could not push {} to user {}: {}", type, userId, e.toString());
        }
    }

    public void sendToConversation(Long conversationId, String type, Object data) {
        for (Member m : members.findByConversationId(conversationId)) {
            sendToUser(m.getUserId(), type, data);
        }
    }

    public void sendError(long userId, String message, String clientId) {
        try {
            Map<String, Object> err = new HashMap<>();
            err.put("message", message);
            err.put("clientId", clientId);
            template.convertAndSendToUser(String.valueOf(userId), "/queue/errors", err);
        } catch (Exception e) {
            log.warn("Could not push error to user {}: {}", userId, e.toString());
        }
    }
}
