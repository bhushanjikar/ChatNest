package com.chatnest.service;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Component;

/** Sliding-window rate limiter, per user, in memory. */
@Component
public class RateLimiter {
    private final ConcurrentHashMap<Long, Deque<Long>> hits = new ConcurrentHashMap<>();

    public boolean allow(long userId, int maxHits, long windowMs) {
        Deque<Long> queue = hits.computeIfAbsent(userId, k -> new ArrayDeque<>());
        synchronized (queue) {
            long now = System.currentTimeMillis();
            while (!queue.isEmpty() && now - queue.peekFirst() > windowMs) {
                queue.pollFirst();
            }
            if (queue.size() >= maxHits) {
                return false;
            }
            queue.addLast(now);
            return true;
        }
    }
}
