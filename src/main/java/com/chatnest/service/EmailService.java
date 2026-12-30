package com.chatnest.service;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Sends a real email when SMTP is configured (SPRING_MAIL_HOST, SPRING_MAIL_PORT, SPRING_MAIL_USERNAME,
 * SPRING_MAIL_PASSWORD ...). Otherwise it only logs, so local testing needs no mail server.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class EmailService {
    private final ObjectProvider<JavaMailSender> mailSender;

    @Value("${app.mail.from:no-reply@chatnest.local}")
    private String from;

    public void send(String to, String subject, String body) {
        log.info("EMAIL to {} | {} | {}", to, subject, body);
        JavaMailSender sender = mailSender.getIfAvailable();
        if (sender == null || to == null || to.isBlank()) {
            return;
        }
        try {
            SimpleMailMessage m = new SimpleMailMessage();
            m.setFrom(from);
            m.setTo(to);
            m.setSubject(subject);
            m.setText(body);
            sender.send(m);
        } catch (Exception e) {
            log.warn("Could not send email to {}: {}", to, e.toString());
        }
    }
}
