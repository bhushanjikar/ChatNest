package com.chatnest.listener;

import java.security.Principal;

import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

import com.chatnest.service.ChatService;
import com.chatnest.service.PresenceService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/** Turns WebSocket connect/disconnect into online/offline presence. */
@Component
@RequiredArgsConstructor
@Slf4j
public class WebSocketEventListener {
    private final PresenceService presence;
    private final ChatService chat;

    @EventListener
    public void onConnected(SessionConnectedEvent event) {
        Principal user = event.getUser();
        if (user == null) return;
        try {
            long userId = Long.parseLong(user.getName());
            String sessionId = StompHeaderAccessor.wrap(event.getMessage()).getSessionId();
            if (presence.connected(sessionId, userId)) {
                chat.userOnline(userId);
            }
        } catch (Exception e) {
            log.warn("Presence (connect) failed: {}", e.toString());
        }
    }

    @EventListener
    public void onDisconnected(SessionDisconnectEvent event) {
        try {
            Long userId = presence.disconnected(event.getSessionId());
            if (userId != null) {
                chat.userOffline(userId);
            }
        } catch (Exception e) {
            log.warn("Presence (disconnect) failed: {}", e.toString());
        }
    }
}
