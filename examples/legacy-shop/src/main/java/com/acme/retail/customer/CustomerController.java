package com.acme.retail.customer;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/customers")
public class CustomerController {
    @Autowired
    private CustomerService customers;

    @GetMapping("/{id}")
    public Customer get(@PathVariable Long id) {
        return customers.find(id);
    }

    @PostMapping
    public Customer create(@RequestBody Customer customer) {
        return customers.register(customer);
    }
}
