package com.chatnest.web;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.AdminUserDto;
import com.chatnest.dto.Dtos.StatsDto;
import com.chatnest.exception.ApiException;
import com.chatnest.service.AdminService;

import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
public class AdminController {
    private final AdminService admin;

    @GetMapping("/stats")
    public StatsDto stats(@RequestAttribute("role") String role) {
        requireAdmin(role);
        return admin.stats();
    }

    @GetMapping("/users")
    public List<AdminUserDto> users(@RequestAttribute("role") String role, @RequestParam(required = false) String q) {
        requireAdmin(role);
        return admin.users(q);
    }

    @PostMapping("/users/{id}/ban")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void ban(@RequestAttribute("role") String role, @PathVariable Long id) {
        requireAdmin(role);
        admin.setBanned(id, true);
    }

    @PostMapping("/users/{id}/unban")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unban(@RequestAttribute("role") String role, @PathVariable Long id) {
        requireAdmin(role);
        admin.setBanned(id, false);
    }

    private void requireAdmin(String role) {
        if (!"ADMIN".equals(role)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Admins only");
        }
    }
}
