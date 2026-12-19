package com.acme.orders;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/orders")
public class OrderController {

    @GetMapping("/{id}")
    public Order get(@PathVariable Long id) {
        return null;
    }

    @PostMapping
    public Order create(@RequestBody Order order) {
        jmsTemplate.convertAndSend("orders.created", order);
        return order;
    }
}
