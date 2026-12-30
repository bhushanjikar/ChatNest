package com.chatnest.config;

import java.time.Instant;
import java.util.List;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.password.PasswordEncoder;

import com.chatnest.dto.Dtos.GroupRequest;
import com.chatnest.model.Role;
import com.chatnest.model.User;
import com.chatnest.repository.UserRepository;
import com.chatnest.service.ConversationService;

@Configuration
public class DataSeeder {

    /** Creates the admin account and (optionally) a few demo users + a welcome group so the app is not empty. */
    @Bean
    CommandLineRunner seed(UserRepository users, PasswordEncoder encoder, ConversationService conversations,
                           @Value("${app.admin.email}") String adminEmail,
                           @Value("${app.admin.password}") String adminPassword,
                           @Value("${app.seed-demo-data:true}") boolean demo) {
        return args -> {
            User admin = users.findByEmailIgnoreCase(adminEmail).orElseGet(() -> users.save(User.builder()
                    .name("Admin").email(adminEmail).passwordHash(encoder.encode(adminPassword)).role(Role.ADMIN)
                    .statusMessage("Keeping the lights on").createdAt(Instant.now()).build()));
            if (!demo || users.existsByEmailIgnoreCase("aarav@chat.com")) {
                return;
            }
            String hash = encoder.encode("Passw0rd!");
            String[][] people = {
                    {"Aarav Sharma", "aarav@chat.com", "Building things"}, {"Diya Patel", "diya@chat.com", "Coffee first"},
                    {"Kabir Singh", "kabir@chat.com", "At the gym"}, {"Meera Iyer", "meera@chat.com", "Busy, ping me"}};
            List<User> created = new java.util.ArrayList<>();
            for (String[] p : people) {
                created.add(users.save(User.builder().name(p[0]).email(p[1]).passwordHash(hash).role(Role.USER)
                        .statusMessage(p[2]).createdAt(Instant.now()).build()));
            }
            conversations.createGroup(created.get(0).getId(), new GroupRequest("Welcome Lounge",
                    List.of(created.get(1).getId(), created.get(2).getId(), created.get(3).getId(), admin.getId())));
        };
    }
}
