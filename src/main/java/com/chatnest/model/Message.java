package com.chatnest.model;

import java.time.Instant;

import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "messages",
        uniqueConstraints = {
                @UniqueConstraint(columnNames = {"conversationId", "seq"}),
                @UniqueConstraint(columnNames = {"conversationId", "clientId"})})
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class Message {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long conversationId;

    /** Client generated id: makes retries idempotent (same id = same message). */
    @Column(nullable = false, length = 64)
    private String clientId;

    /** 0 for system messages. */
    @Column(nullable = false)
    private Long senderId;

    @Column(nullable = false)
    private long seq;

    @Column(nullable = false, length = 2000)
    private String content;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MessageType type;

    private boolean edited;
    private boolean deleted;
    private Instant createdAt;
}
