package com.chatnest.model;

import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "blocks", uniqueConstraints = @UniqueConstraint(columnNames = {"blockerId", "blockedId"}))
@Getter @Setter @NoArgsConstructor @AllArgsConstructor
public class Block {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long blockerId;

    @Column(nullable = false)
    private Long blockedId;
}
