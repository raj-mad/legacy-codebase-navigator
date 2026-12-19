package com.acme.shop;

import org.springframework.stereotype.Service;

@Service
public class OrderService {
    private final OrderRepository repo;
    private final KafkaTemplate kafkaTemplate;

    public OrderService(OrderRepository repo, KafkaTemplate kafkaTemplate) {
        this.repo = repo;
        this.kafkaTemplate = kafkaTemplate;
    }

    public String describe(Long id) {
        LegacyPricing pricing = new LegacyPricing();
        kafkaTemplate.send("order.placed", id);
        return repo.find(id) + pricing.quote(id);
    }
}
