package com.chatnest.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.chatnest.model.User;

public interface UserRepository extends JpaRepository<User, Long> {
    Optional<User> findByEmailIgnoreCase(String email);

    boolean existsByEmailIgnoreCase(String email);

    @Query("select u from User u where u.id <> :me and u.banned = false and "
            + "(lower(u.name) like lower(concat('%', :q, '%')) or lower(u.email) like lower(concat('%', :q, '%'))) order by u.name")
    List<User> search(@Param("me") Long me, @Param("q") String q, Pageable pageable);

    List<User> findTop50ByOrderByIdDesc();

    List<User> findTop50ByNameContainingIgnoreCaseOrEmailContainingIgnoreCase(String name, String email);
}
