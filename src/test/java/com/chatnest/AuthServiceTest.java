package com.chatnest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;

import com.chatnest.dto.Dtos.AuthResponse;
import com.chatnest.dto.Dtos.LoginRequest;
import com.chatnest.dto.Dtos.RegisterRequest;
import com.chatnest.exception.ApiException;
import com.chatnest.model.Role;
import com.chatnest.model.User;
import com.chatnest.repository.UserRepository;
import com.chatnest.security.JwtService;
import com.chatnest.service.AuthService;
import com.chatnest.service.DtoMapper;

@ExtendWith(MockitoExtension.class)
class AuthServiceTest {

    @Mock UserRepository users;
    @Mock PasswordEncoder encoder;
    @Mock JwtService jwt;
    @Mock DtoMapper mapper;
    @InjectMocks AuthService service;

    private User user(boolean banned) {
        return User.builder().id(1L).name("Asha").email("a@b.com").passwordHash("hash").role(Role.USER).banned(banned).build();
    }

    @Test
    void duplicateEmailIsRejected() {
        when(users.existsByEmailIgnoreCase("a@b.com")).thenReturn(true);

        ApiException ex = assertThrows(ApiException.class,
                () -> service.register(new RegisterRequest("Asha", "a@b.com", "Passw0rd!")));

        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
        verify(users, never()).save(any());
    }

    @Test
    void loginReturnsATokenForValidCredentials() {
        User u = user(false);
        when(users.findByEmailIgnoreCase("a@b.com")).thenReturn(Optional.of(u));
        when(encoder.matches("pw", "hash")).thenReturn(true);
        when(jwt.generate(u)).thenReturn("tok");
        when(jwt.getTtlSeconds()).thenReturn(3600L);

        AuthResponse res = service.login(new LoginRequest("a@b.com", "pw"));

        assertEquals("tok", res.token());
    }

    @Test
    void wrongPasswordIsUnauthorized() {
        when(users.findByEmailIgnoreCase("a@b.com")).thenReturn(Optional.of(user(false)));
        when(encoder.matches("bad", "hash")).thenReturn(false);

        ApiException ex = assertThrows(ApiException.class, () -> service.login(new LoginRequest("a@b.com", "bad")));

        assertEquals(HttpStatus.UNAUTHORIZED, ex.getStatus());
    }

    @Test
    void suspendedAccountsCannotLogIn() {
        when(users.findByEmailIgnoreCase("a@b.com")).thenReturn(Optional.of(user(true)));
        when(encoder.matches("pw", "hash")).thenReturn(true);

        ApiException ex = assertThrows(ApiException.class, () -> service.login(new LoginRequest("a@b.com", "pw")));

        assertEquals(HttpStatus.FORBIDDEN, ex.getStatus());
    }
}
