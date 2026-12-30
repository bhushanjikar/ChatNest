package com.chatnest.web;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import com.chatnest.dto.Dtos.ConversationDto;
import com.chatnest.dto.Dtos.DirectRequest;
import com.chatnest.dto.Dtos.GroupRequest;
import com.chatnest.dto.Dtos.MembersRequest;
import com.chatnest.dto.Dtos.MessageDto;
import com.chatnest.dto.Dtos.MuteRequest;
import com.chatnest.service.ChatService;
import com.chatnest.service.ConversationService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/conversations")
@RequiredArgsConstructor
public class ConversationController {
    private final ConversationService conversations;
    private final ChatService chat;

    @GetMapping
    public List<ConversationDto> list(@RequestAttribute("userId") Long userId) {
        return conversations.list(userId);
    }

    @GetMapping("/{id}")
    public ConversationDto get(@RequestAttribute("userId") Long userId, @PathVariable Long id) {
        return conversations.get(userId, id);
    }

    @PostMapping("/direct")
    public ConversationDto direct(@RequestAttribute("userId") Long userId, @Valid @RequestBody DirectRequest r) {
        return conversations.direct(userId, r.userId());
    }

    @PostMapping("/group")
    @ResponseStatus(HttpStatus.CREATED)
    public ConversationDto group(@RequestAttribute("userId") Long userId, @Valid @RequestBody GroupRequest r) {
        return conversations.createGroup(userId, r);
    }

    @PostMapping("/{id}/members")
    public ConversationDto addMembers(@RequestAttribute("userId") Long userId, @PathVariable Long id,
                                      @Valid @RequestBody MembersRequest r) {
        return conversations.addMembers(userId, id, r);
    }

    @DeleteMapping("/{id}/members/{memberId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(@RequestAttribute("userId") Long userId, @PathVariable Long id, @PathVariable Long memberId) {
        conversations.removeMember(userId, id, memberId);
    }

    @PutMapping("/{id}/mute")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void mute(@RequestAttribute("userId") Long userId, @PathVariable Long id, @RequestBody MuteRequest r) {
        conversations.mute(userId, id, r.muted());
    }

    /** before=N: older messages; after=N: everything newer (reconnect catch-up). Always oldest -> newest. */
    @GetMapping("/{id}/messages")
    public List<MessageDto> messages(@RequestAttribute("userId") Long userId, @PathVariable Long id,
                                     @RequestParam(required = false) Long before,
                                     @RequestParam(required = false) Long after,
                                     @RequestParam(required = false) Integer limit) {
        return chat.history(userId, id, before, after, limit);
    }
}
