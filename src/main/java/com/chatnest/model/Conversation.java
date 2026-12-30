package com.chatnest.model;

import java.time.Instant;

import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "conversations")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class Conversation {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private ConversationType type;

    @Column(length = 80)
    private String name;

    /** "minUserId:maxUserId" for direct chats, so a pair of users has exactly one conversation. */
    @Column(unique = true, length = 40)
    private String directKey;

    private Long createdBy;

    /** Last assigned message sequence number. Messages are ordered by this, not by client clocks. */
    private long lastSeq;

    private Instant createdAt;
    private Instant updatedAt;
}
