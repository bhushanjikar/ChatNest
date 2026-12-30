package com.chatnest.web;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.IntegrationNotification;
import com.chatnest.dto.Dtos.NotificationDto;
import com.chatnest.exception.ApiException;
import com.chatnest.model.User;
import com.chatnest.repository.UserRepository;
import com.chatnest.service.NotificationService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

/**
 * Lets other applications (e.g. the e-commerce backend) push a notification to a ChatNest user.
 * Authenticated with the X-API-Key header instead of a user token.
 *   curl -X POST localhost:8090/api/integrations/notifications -H "X-API-Key: dev-integration-key" \
 *        -H "Content-Type: application/json" -d '{"email":"diya@chat.com","title":"Order shipped","body":"Order #12 is on its way","type":"ORDER"}'
 */
@RestController
@RequestMapping("/api/integrations")
@RequiredArgsConstructor
public class IntegrationController {
    private final NotificationService notifications;
    private final UserRepository users;

    @Value("${app.integration.api-key}")
    private String apiKey;

    @PostMapping("/notifications")
    @ResponseStatus(HttpStatus.CREATED)
    public NotificationDto notify(@RequestHeader(value = "X-API-Key", required = false) String key,
                                  @Valid @RequestBody IntegrationNotification r) {
        if (key == null || !MessageDigest.isEqual(key.getBytes(StandardCharsets.UTF_8), apiKey.getBytes(StandardCharsets.UTF_8))) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid API key");
        }
        User target = r.userId() != null
                ? users.findById(r.userId()).orElse(null)
                : (r.email() == null ? null : users.findByEmailIgnoreCase(r.email()).orElse(null));
        if (target == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Target user not found (send userId or email)");
        }
        return notifications.create(target.getId(), r.type(), r.title(), r.body(), null);
    }
}
