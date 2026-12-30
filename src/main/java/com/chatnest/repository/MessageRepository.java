package com.chatnest.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import com.chatnest.model.Message;
import com.chatnest.model.MessageType;

public interface MessageRepository extends JpaRepository<Message, Long> {
    Optional<Message> findByConversationIdAndClientId(Long conversationId, String clientId);

    Optional<Message> findTopByConversationIdOrderBySeqDesc(Long conversationId);

    List<Message> findByConversationIdOrderBySeqDesc(Long conversationId, Pageable pageable);

    List<Message> findByConversationIdAndSeqLessThanOrderBySeqDesc(Long conversationId, long seq, Pageable pageable);

    List<Message> findByConversationIdAndSeqGreaterThanOrderBySeqAsc(Long conversationId, long seq, Pageable pageable);

    long countByConversationIdAndSeqGreaterThanAndSenderIdNotAndTypeAndDeletedFalse(
            Long conversationId, long seq, Long senderId, MessageType type);

    long countByCreatedAtAfter(Instant since);
}
