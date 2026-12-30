package com.chatnest.web;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.NotificationDto;
import com.chatnest.service.NotificationService;

import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/notifications")
@RequiredArgsConstructor
public class NotificationController {
    private final NotificationService notifications;

    @GetMapping
    public List<NotificationDto> feed(@RequestAttribute("userId") Long userId) {
        return notifications.feed(userId);
    }

    @PostMapping("/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void readAll(@RequestAttribute("userId") Long userId) {
        notifications.markAllSeen(userId);
    }
}
