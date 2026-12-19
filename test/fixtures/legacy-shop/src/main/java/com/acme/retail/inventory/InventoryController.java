package com.acme.retail.inventory;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/stock")
public class InventoryController {
    @Autowired
    private InventoryService inventory;

    @GetMapping("/{sku}")
    public StockItem get(@PathVariable Long sku) { return inventory.find(sku); }
}
