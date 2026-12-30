package com.chatnest;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class ChatNestApplication {
    public static void main(String[] args) {
        SpringApplication.run(ChatNestApplication.class, args);
    }
}
