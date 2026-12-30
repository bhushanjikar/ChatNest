package com.chatnest.web;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.EditRequest;
import com.chatnest.dto.Dtos.MessageDto;
import com.chatnest.service.ChatService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/messages")
@RequiredArgsConstructor
public class MessageController {
    private final ChatService chat;

    @PutMapping("/{id}")
    public MessageDto edit(@RequestAttribute("userId") Long userId, @PathVariable Long id,
                           @Valid @RequestBody EditRequest r) {
        return chat.edit(userId, id, r.content());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@RequestAttribute("userId") Long userId, @RequestAttribute("role") String role,
                       @PathVariable Long id) {
        chat.delete(userId, "ADMIN".equals(role), id);
    }
}
