package com.chatnest.web;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.UpdateProfileRequest;
import com.chatnest.dto.Dtos.UserDto;
import com.chatnest.service.UserService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/users")
@RequiredArgsConstructor
public class UserController {
    private final UserService users;

    @GetMapping("/me")
    public UserDto me(@RequestAttribute("userId") Long userId) {
        return users.me(userId);
    }

    @PutMapping("/me")
    public UserDto update(@RequestAttribute("userId") Long userId, @Valid @RequestBody UpdateProfileRequest r) {
        return users.update(userId, r);
    }

    @GetMapping
    public List<UserDto> search(@RequestAttribute("userId") Long userId, @RequestParam(required = false) String q) {
        return users.search(userId, q);
    }

    @GetMapping("/blocked")
    public List<Long> blocked(@RequestAttribute("userId") Long userId) {
        return users.blocked(userId);
    }

    @PostMapping("/{id}/block")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void block(@RequestAttribute("userId") Long userId, @PathVariable Long id) {
        users.block(userId, id);
    }

    @DeleteMapping("/{id}/block")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unblock(@RequestAttribute("userId") Long userId, @PathVariable Long id) {
        users.unblock(userId, id);
    }
}
