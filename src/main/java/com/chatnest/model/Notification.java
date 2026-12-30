package com.chatnest.model;

import java.time.Instant;

import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "notifications", indexes = @Index(columnList = "userId"))
@Getter @Setter @NoArgsConstructor @AllArgsConstructor
public class Notification {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long userId;

    /** MESSAGE, GROUP, SYSTEM ... */
    @Column(nullable = false, length = 20)
    private String type;

    @Column(length = 120)
    private String title;

    @Column(length = 300)
    private String body;

    private Long conversationId;

    /** Newest message seq this notification refers to (to know if it has been read meanwhile). */
    private Long messageSeq;

    /** Several unread messages in one chat are merged into one notification. */
    private int repeatCount;

    private boolean seen;

    /** True while an email may still have to be sent if the message stays unread. */
    private boolean emailPending;

    private Instant createdAt;
}
