package com.acme.retail.shipping;

import org.springframework.stereotype.Service;

@Service
public class ShippingService {
    private final ShipmentDao dao;

    public ShippingService(ShipmentDao dao) {
        this.dao = dao;
    }

    public Shipment find(Long id) { return dao.load(id); }

    @JmsListener(destination = "invoice.created")
    public void onInvoiceCreated(Object invoice) { dao.schedule(invoice); }
}
