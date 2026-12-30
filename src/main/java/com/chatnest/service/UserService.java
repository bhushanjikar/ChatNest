package com.chatnest.service;

import java.util.List;

import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.chatnest.dto.Dtos.UpdateProfileRequest;
import com.chatnest.dto.Dtos.UserDto;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Block;
import com.chatnest.model.User;
import com.chatnest.repository.BlockRepository;
import com.chatnest.repository.UserRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class UserService {
    private final UserRepository users;
    private final BlockRepository blocks;
    private final DtoMapper mapper;

    public UserDto me(Long id) {
        return mapper.user(find(id));
    }

    public UserDto update(Long id, UpdateProfileRequest r) {
        User u = find(id);
        if (r.name() != null && !r.name().isBlank()) u.setName(r.name().trim());
        if (r.statusMessage() != null) u.setStatusMessage(r.statusMessage().trim());
        return mapper.user(users.save(u));
    }

    public List<UserDto> search(Long me, String q) {
        return users.search(me, q == null ? "" : q.trim(), PageRequest.of(0, 20)).stream().map(mapper::user).toList();
    }

    public void block(Long me, Long other) {
        if (me.equals(other)) throw new ApiException(HttpStatus.BAD_REQUEST, "You cannot block yourself");
        find(other);
        if (!blocks.existsByBlockerIdAndBlockedId(me, other)) {
            blocks.save(new Block(null, me, other));
        }
    }

    public void unblock(Long me, Long other) {
        blocks.findByBlockerIdAndBlockedId(me, other).ifPresent(blocks::delete);
    }

    public List<Long> blocked(Long me) {
        return blocks.findByBlockerId(me).stream().map(Block::getBlockedId).toList();
    }

    private User find(Long id) {
        return users.findById(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
    }
}
