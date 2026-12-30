package com.chatnest.security;

import java.io.IOException;

import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.chatnest.model.User;
import com.chatnest.repository.UserRepository;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;

/** Protects every /api/** endpoint except login/register and the API-key based integration endpoint. */
@Component
@RequiredArgsConstructor
public class JwtAuthFilter extends OncePerRequestFilter {
    private final JwtService jwt;
    private final UserRepository users;

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String p = request.getRequestURI();
        return "OPTIONS".equals(request.getMethod())
                || !p.startsWith("/api/")
                || p.startsWith("/api/auth/")
                || p.startsWith("/api/integrations/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String header = req.getHeader("Authorization");
        if (header == null || !header.startsWith("Bearer ")) {
            reject(res, "Missing token");
            return;
        }
        User user;
        try {
            Claims claims = jwt.parse(header.substring(7));
            user = users.findById(Long.parseLong(claims.getSubject())).orElse(null);
        } catch (JwtException | IllegalArgumentException e) {
            reject(res, "Invalid or expired token");
            return;
        }
        if (user == null || user.isBanned()) {
            reject(res, "Account disabled");
            return;
        }
        req.setAttribute("userId", user.getId());
        req.setAttribute("role", user.getRole().name());
        chain.doFilter(req, res);
    }

    private void reject(HttpServletResponse res, String message) throws IOException {
        res.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        res.setContentType("application/json");
        res.getWriter().write("{\"status\":401,\"error\":\"Unauthorized\",\"message\":\"" + message + "\"}");
    }
}
