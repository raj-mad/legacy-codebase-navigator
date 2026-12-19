package com.acme.shop;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/customers")
public class CustomerController {
    @Autowired
    private CustomerService customers;

    @GetMapping
    public Object list() {
        return customers.all();
    }
}
