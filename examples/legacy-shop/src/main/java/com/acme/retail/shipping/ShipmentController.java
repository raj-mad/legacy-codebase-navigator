package com.acme.retail.shipping;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/shipments")
public class ShipmentController {
    @Autowired
    private ShippingService shipping;

    @GetMapping("/{id}")
    public Shipment get(@PathVariable Long id) { return shipping.find(id); }
}
