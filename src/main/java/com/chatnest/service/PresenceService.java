package com.chatnest.service;

import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Service;

/** Tracks which users have at least one open WebSocket session (in memory, single instance). */
@Service
public class PresenceService {
    private final ConcurrentHashMap<String, Long> sessions = new ConcurrentHashMap<>();

    /** @return true if this is the user's first open session (they just came online). */
    public boolean connected(String sessionId, long userId) {
        boolean wasOnline = isOnline(userId);
        sessions.put(sessionId, userId);
        return !wasOnline;
    }

    /** @return the user id if that was their last session (they just went offline), otherwise null. */
    public Long disconnected(String sessionId) {
        Long userId = sessions.remove(sessionId);
        if (userId == null) {
            return null;
        }
        return isOnline(userId) ? null : userId;
    }

    public boolean isOnline(long userId) {
        return sessions.containsValue(userId);
    }

    public int onlineUsers() {
        return (int) sessions.values().stream().distinct().count();
    }
}
