package com.chatnest.service;

import java.time.Instant;

import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import com.chatnest.dto.Dtos.AuthResponse;
import com.chatnest.dto.Dtos.LoginRequest;
import com.chatnest.dto.Dtos.RegisterRequest;
import com.chatnest.dto.Dtos.UserDto;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Role;
import com.chatnest.model.User;
import com.chatnest.repository.UserRepository;
import com.chatnest.security.JwtService;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class AuthService {
    private final UserRepository users;
    private final PasswordEncoder encoder;
    private final JwtService jwt;
    private final DtoMapper mapper;

    public UserDto register(RegisterRequest r) {
        if (users.existsByEmailIgnoreCase(r.email())) {
            throw new ApiException(HttpStatus.CONFLICT, "Email already registered");
        }
        User saved = users.save(User.builder()
                .name(r.name().trim()).email(r.email().trim().toLowerCase())
                .passwordHash(encoder.encode(r.password())).role(Role.USER)
                .statusMessage("Hey there! I am using ChatNest").createdAt(Instant.now()).build());
        return mapper.user(saved);
    }

    public AuthResponse login(LoginRequest r) {
        User u = users.findByEmailIgnoreCase(r.email().trim())
                .filter(x -> encoder.matches(r.password(), x.getPasswordHash()))
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Invalid email or password"));
        if (u.isBanned()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "This account has been suspended");
        }
        return new AuthResponse(jwt.generate(u), mapper.user(u), jwt.getTtlSeconds());
    }
}
