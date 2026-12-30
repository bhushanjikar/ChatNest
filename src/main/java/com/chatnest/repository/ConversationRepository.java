package com.chatnest.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.chatnest.model.Conversation;

import jakarta.persistence.LockModeType;

public interface ConversationRepository extends JpaRepository<Conversation, Long> {

    /** Row lock: serializes sequence-number assignment for one conversation. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from Conversation c where c.id = :id")
    Optional<Conversation> findByIdForUpdate(@Param("id") Long id);

    Optional<Conversation> findByDirectKey(String directKey);

    @Query("select c from Conversation c where c.id in (select m.conversationId from Member m where m.userId = :u) order by c.updatedAt desc")
    List<Conversation> findForUser(@Param("u") Long userId);
}
