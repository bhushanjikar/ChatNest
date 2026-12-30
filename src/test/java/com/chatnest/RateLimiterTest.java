package com.chatnest;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.chatnest.service.RateLimiter;

class RateLimiterTest {

    @Test
    void blocksAfterTheLimitIsReached() {
        RateLimiter limiter = new RateLimiter();
        assertTrue(limiter.allow(1L, 3, 10_000));
        assertTrue(limiter.allow(1L, 3, 10_000));
        assertTrue(limiter.allow(1L, 3, 10_000));
        assertFalse(limiter.allow(1L, 3, 10_000));
    }

    @Test
    void limitsAreTrackedPerUser() {
        RateLimiter limiter = new RateLimiter();
        assertTrue(limiter.allow(1L, 1, 10_000));
        assertFalse(limiter.allow(1L, 1, 10_000));
        assertTrue(limiter.allow(2L, 1, 10_000));
    }

    @Test
    void allowsAgainAfterTheWindowPasses() throws InterruptedException {
        RateLimiter limiter = new RateLimiter();
        assertTrue(limiter.allow(1L, 1, 50));
        assertFalse(limiter.allow(1L, 1, 50));
        Thread.sleep(80);
        assertTrue(limiter.allow(1L, 1, 50));
    }
}
