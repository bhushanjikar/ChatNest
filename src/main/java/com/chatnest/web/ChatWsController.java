package com.chatnest.web;

import java.security.Principal;

import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.stereotype.Controller;

import com.chatnest.dto.Dtos.SendRequest;
import com.chatnest.dto.Dtos.SeqRequest;
import com.chatnest.dto.Dtos.TypingRequest;
import com.chatnest.exception.ApiException;
import com.chatnest.service.ChatService;
import com.chatnest.service.EventService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * STOMP endpoints (client SEND destinations, prefixed with /app):
 *   /app/chat.send    {conversationId, clientId, content}
 *   /app/chat.typing  {conversationId, typing}
 *   /app/chat.ack     {conversationId, upToSeq}   (delivered)
 *   /app/chat.read    {conversationId, upToSeq}
 * Errors are returned to the sender only, on /user/queue/errors.
 */
@Controller
@RequiredArgsConstructor
@Slf4j
public class ChatWsController {
    private final ChatService chat;
    private final EventService events;

    @MessageMapping("/chat.send")
    public void send(@Payload SendRequest req, Principal principal) {
        long userId = Long.parseLong(principal.getName());
        try {
            chat.send(userId, req);
        } catch (ApiException e) {
            events.sendError(userId, e.getMessage(), req == null ? null : req.clientId());
        } catch (Exception e) {
            log.error("send failed", e);
            events.sendError(userId, "Could not send the message, please try again", req == null ? null : req.clientId());
        }
    }

    @MessageMapping("/chat.typing")
    public void typing(@Payload TypingRequest req, Principal principal) {
        long userId = Long.parseLong(principal.getName());
        try {
            chat.typing(userId, req.conversationId(), req.typing());
        } catch (ApiException e) {
            log.debug("typing rejected: {}", e.getMessage());
        }
    }

    @MessageMapping("/chat.ack")
    public void ack(@Payload SeqRequest req, Principal principal) {
        long userId = Long.parseLong(principal.getName());
        try {
            chat.ack(userId, req.conversationId(), req.upToSeq());
        } catch (ApiException e) {
            log.debug("ack rejected: {}", e.getMessage());
        }
    }

    @MessageMapping("/chat.read")
    public void read(@Payload SeqRequest req, Principal principal) {
        long userId = Long.parseLong(principal.getName());
        try {
            chat.read(userId, req.conversationId(), req.upToSeq());
        } catch (ApiException e) {
            log.debug("read rejected: {}", e.getMessage());
        }
    }
}
