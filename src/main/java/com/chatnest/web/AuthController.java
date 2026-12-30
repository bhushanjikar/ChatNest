package com.chatnest.web;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.AuthResponse;
import com.chatnest.dto.Dtos.LoginRequest;
import com.chatnest.dto.Dtos.RegisterRequest;
import com.chatnest.dto.Dtos.UserDto;
import com.chatnest.service.AuthService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/auth")
@RequiredArgsConstructor
public class AuthController {
    private final AuthService auth;

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public UserDto register(@Valid @RequestBody RegisterRequest r) {
        return auth.register(r);
    }

    @PostMapping("/login")
    public AuthResponse login(@Valid @RequestBody LoginRequest r) {
        return auth.login(r);
    }
}
