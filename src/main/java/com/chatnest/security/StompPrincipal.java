package com.chatnest.security;

import java.security.Principal;

/** The authenticated WebSocket user. getName() is the numeric user id (as text). */
public record StompPrincipal(String name) implements Principal {
    @Override
    public String getName() {
        return name;
    }
}
