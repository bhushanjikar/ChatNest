package com.chatnest.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import com.chatnest.model.Member;

public interface MemberRepository extends JpaRepository<Member, Long> {
    List<Member> findByConversationId(Long conversationId);

    List<Member> findByUserId(Long userId);

    Optional<Member> findByConversationIdAndUserId(Long conversationId, Long userId);

    /** Everyone who shares at least one conversation with this user (their "contacts"). */
    @Query("select distinct m2.userId from Member m1, Member m2 "
            + "where m1.conversationId = m2.conversationId and m1.userId = :u and m2.userId <> :u")
    List<Long> findContactIds(@Param("u") Long userId);

    @Modifying
    @Transactional
    @Query("update Member m set m.lastDeliveredSeq = :seq where m.conversationId = :c and m.userId = :u and m.lastDeliveredSeq < :seq")
    int bumpDelivered(@Param("c") Long conversationId, @Param("u") Long userId, @Param("seq") long seq);

    @Modifying
    @Transactional
    @Query("update Member m set m.lastReadSeq = :seq where m.conversationId = :c and m.userId = :u and m.lastReadSeq < :seq")
    int bumpRead(@Param("c") Long conversationId, @Param("u") Long userId, @Param("seq") long seq);
}
