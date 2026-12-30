package com.chatnest.service;

import java.time.Instant;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.chatnest.dto.Dtos.AdminUserDto;
import com.chatnest.dto.Dtos.StatsDto;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Role;
import com.chatnest.model.User;
import com.chatnest.repository.ConversationRepository;
import com.chatnest.repository.MessageRepository;
import com.chatnest.repository.UserRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class AdminService {
    private final UserRepository users;
    private final ConversationRepository conversations;
    private final MessageRepository messages;
    private final PresenceService presence;

    public StatsDto stats() {
        return new StatsDto(users.count(), conversations.count(), messages.count(), presence.onlineUsers(),
                messages.countByCreatedAtAfter(Instant.now().minusSeconds(60)));
    }

    public List<AdminUserDto> users(String q) {
        List<User> list = q == null || q.isBlank()
                ? users.findTop50ByOrderByIdDesc()
                : users.findTop50ByNameContainingIgnoreCaseOrEmailContainingIgnoreCase(q.trim(), q.trim());
        return list.stream().map(u -> new AdminUserDto(u.getId(), u.getName(), u.getEmail(), u.getRole().name(),
                u.isBanned(), presence.isOnline(u.getId()), u.getLastSeen())).toList();
    }

    /** A banned user can no longer log in, call the API, connect a WebSocket or send messages. */
    public void setBanned(Long id, boolean banned) {
        User u = users.findById(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        if (u.getRole() == Role.ADMIN) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Administrators cannot be suspended");
        }
        u.setBanned(banned);
        users.save(u);
    }
}
