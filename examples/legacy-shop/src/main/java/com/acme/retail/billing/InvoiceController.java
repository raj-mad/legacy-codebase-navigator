package com.acme.retail.billing;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/invoices")
public class InvoiceController {
    @Autowired
    private BillingService billing;

    @GetMapping("/{id}")
    public Invoice get(@PathVariable Long id) { return billing.find(id); }
}
