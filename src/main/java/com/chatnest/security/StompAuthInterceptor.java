package com.chatnest.security;

import java.util.Set;

import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessagingException;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.stereotype.Component;

import com.chatnest.model.User;
import com.chatnest.repository.UserRepository;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import lombok.RequiredArgsConstructor;

/**
 * WebSocket security:
 *  - CONNECT must carry a valid JWT (Authorization header of the STOMP frame),
 *  - clients may only subscribe to their OWN queues (/user/queue/...), so nobody can listen to someone else's chat,
 *  - clients may only SEND to /app/**.
 * Membership of each conversation is verified again on every send/read/typing in ChatService.
 */
@Component
@RequiredArgsConstructor
public class StompAuthInterceptor implements ChannelInterceptor {
    private static final Set<String> ALLOWED_SUBSCRIPTIONS = Set.of("/user/queue/events", "/user/queue/errors");

    private final JwtService jwt;
    private final UserRepository users;

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        StompHeaderAccessor acc = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (acc == null || acc.getCommand() == null) {
            return message;
        }
        StompCommand cmd = acc.getCommand();
        if (StompCommand.CONNECT.equals(cmd)) {
            String header = acc.getFirstNativeHeader("Authorization");
            if (header == null || !header.startsWith("Bearer ")) {
                throw new MessagingException("Missing token");
            }
            try {
                Claims claims = jwt.parse(header.substring(7));
                User user = users.findById(Long.parseLong(claims.getSubject()))
                        .orElseThrow(() -> new MessagingException("Unknown user"));
                if (user.isBanned()) {
                    throw new MessagingException("Account disabled");
                }
                acc.setUser(new StompPrincipal(String.valueOf(user.getId())));
            } catch (JwtException | IllegalArgumentException e) {
                throw new MessagingException("Invalid or expired token");
            }
        } else if (StompCommand.SUBSCRIBE.equals(cmd)) {
            if (acc.getUser() == null || !ALLOWED_SUBSCRIPTIONS.contains(acc.getDestination())) {
                throw new MessagingException("Subscription not allowed: " + acc.getDestination());
            }
        } else if (StompCommand.SEND.equals(cmd)) {
            String dest = acc.getDestination();
            if (acc.getUser() == null || dest == null || !dest.startsWith("/app/")) {
                throw new MessagingException("Sending to this destination is not allowed");
            }
        }
        return message;
    }
}
