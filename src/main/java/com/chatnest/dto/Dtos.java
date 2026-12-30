package com.chatnest.dto;

import java.time.Instant;
import java.util.List;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** All request/response/event shapes in one place. The frontend relies on these exact JSON field names. */
public class Dtos {

    // ---------- requests ----------
    public record RegisterRequest(
            @NotBlank @Size(max = 80) String name,
            @NotBlank @Email String email,
            @NotBlank @Size(min = 8, max = 100, message = "must be 8 to 100 characters") String password) {}

    public record LoginRequest(@NotBlank String email, @NotBlank String password) {}

    public record UpdateProfileRequest(@Size(max = 80) String name, @Size(max = 120) String statusMessage) {}

    public record DirectRequest(@NotNull Long userId) {}

    public record GroupRequest(@NotBlank @Size(max = 60) String name, @NotEmpty List<Long> memberIds) {}

    public record MembersRequest(@NotEmpty List<Long> userIds) {}

    public record MuteRequest(boolean muted) {}

    public record EditRequest(@NotBlank @Size(max = 2000) String content) {}

    public record IntegrationNotification(Long userId, String email, @NotBlank @Size(max = 120) String title,
                                          @Size(max = 300) String body, String type) {}

    // ---------- websocket (STOMP) payloads from the client ----------
    public record SendRequest(Long conversationId, String clientId, String content) {}

    public record TypingRequest(Long conversationId, boolean typing) {}

    public record SeqRequest(Long conversationId, Long upToSeq) {}

    // ---------- responses ----------
    public record UserDto(Long id, String name, String email, String role, String statusMessage,
                          boolean online, Instant lastSeen) {}

    public record AuthResponse(String token, UserDto user, long expiresInSeconds) {}

    public record MemberDto(Long userId, String name, String role, long lastReadSeq, long lastDeliveredSeq,
                            boolean online, Instant lastSeen) {}

    public record MessageDto(Long id, Long conversationId, String clientId, Long senderId, String senderName,
                             long seq, String content, String type, boolean edited, boolean deleted, Instant createdAt) {}

    public record ConversationDto(Long id, String type, String name, Long createdBy, long lastSeq,
                                  MessageDto lastMessage, long unread, boolean muted, String myRole,
                                  List<MemberDto> members, Instant updatedAt) {}

    public record NotificationDto(Long id, String type, String title, String body, Long conversationId,
                                  int count, boolean seen, Instant createdAt) {}

    public record AdminUserDto(Long id, String name, String email, String role, boolean banned, boolean online,
                               Instant lastSeen) {}

    public record StatsDto(long users, long conversations, long messages, long onlineUsers, long messagesLastMinute) {}

    // ---------- events pushed over /user/queue/events ----------
    public record ReceiptEvent(Long conversationId, Long userId, String kind, long upToSeq) {}

    public record TypingEvent(Long conversationId, Long userId, String name, boolean typing) {}

    public record PresenceEvent(Long userId, boolean online, Instant lastSeen) {}
}
