package com.chatnest.model;

import java.time.Instant;

import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "members",
        uniqueConstraints = @UniqueConstraint(columnNames = {"conversationId", "userId"}),
        indexes = @Index(columnList = "userId"))
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class Member {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long conversationId;

    @Column(nullable = false)
    private Long userId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MemberRole role;

    private long lastReadSeq;
    private long lastDeliveredSeq;
    private boolean muted;
    private Instant joinedAt;

    /** When we last emailed this member about unread messages here (used for throttling). */
    private Instant lastEmailAt;
}
