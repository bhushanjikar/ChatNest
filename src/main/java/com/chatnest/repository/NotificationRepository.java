package com.chatnest.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import com.chatnest.model.Notification;

public interface NotificationRepository extends JpaRepository<Notification, Long> {
    List<Notification> findTop50ByUserIdOrderByCreatedAtDesc(Long userId);

    Optional<Notification> findFirstByUserIdAndConversationIdAndTypeAndSeenFalseOrderByCreatedAtDesc(
            Long userId, Long conversationId, String type);

    List<Notification> findByEmailPendingTrueAndCreatedAtBefore(Instant before);

    @Modifying
    @Transactional
    @Query("update Notification n set n.seen = true, n.emailPending = false where n.userId = :u and n.conversationId = :c and n.seen = false")
    int markConversationSeen(@Param("u") Long userId, @Param("c") Long conversationId);

    @Modifying
    @Transactional
    @Query("update Notification n set n.seen = true, n.emailPending = false where n.userId = :u and n.seen = false")
    int markAllSeen(@Param("u") Long userId);
}
