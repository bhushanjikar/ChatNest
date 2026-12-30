package com.chatnest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.chatnest.service.PresenceService;

class PresenceServiceTest {

    @Test
    void userIsOnlineWhileAnySessionIsOpen() {
        PresenceService p = new PresenceService();
        assertTrue(p.connected("s1", 7L), "first session = just came online");
        assertFalse(p.connected("s2", 7L), "second tab does not count as coming online again");
        assertTrue(p.isOnline(7L));
        assertEquals(1, p.onlineUsers());

        assertNull(p.disconnected("s1"), "still has another session");
        assertTrue(p.isOnline(7L));
        assertEquals(7L, p.disconnected("s2"), "last session closed = went offline");
        assertFalse(p.isOnline(7L));
    }

    @Test
    void unknownSessionIsIgnored() {
        assertNull(new PresenceService().disconnected("nope"));
    }
}
