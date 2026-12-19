package com.acme.retail.inventory;

import org.springframework.stereotype.Service;

@Service
public class InventoryService {
    private final InventoryDao dao;

    public InventoryService(InventoryDao dao) {
        this.dao = dao;
    }

    public StockItem find(Long sku) { return dao.load(sku); }

    public void reserve(Object order) { dao.reserve(order); }

    @JmsListener(destination = "order.cancelled")
    public void onOrderCancelled(Long orderId) { dao.release(orderId); }
}
