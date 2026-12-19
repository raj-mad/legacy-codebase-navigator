package com.acme.retail.order;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/orders")
public class OrderController {
    @Autowired
    private OrderService orders;

    @GetMapping("/{id}")
    public Order get(@PathVariable Long id) { return orders.find(id); }

    @PostMapping
    public Order place(@RequestBody Order order) { return orders.place(order); }

    @PutMapping("/{id}/cancel")
    public void cancel(@PathVariable Long id) { orders.cancel(id); }
}
