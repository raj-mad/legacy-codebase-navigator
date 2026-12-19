package com.acme.shop;

import org.springframework.stereotype.Service;

@Service
public class CustomerService {
    private final CustomerRepository repo;

    public CustomerService(CustomerRepository repo) {
        this.repo = repo;
    }

    public Object all() {
        return repo.findAll();
    }

    @KafkaListener(topics = "order.placed")
    public void onOrderPlaced(Long id) {}
}
