package com.acme.retail.billing;

import org.springframework.stereotype.Service;

@Service
public class BillingService {
    private final InvoiceDao dao;

    public BillingService(InvoiceDao dao) {
        this.dao = dao;
    }

    public Invoice find(Long id) { return dao.load(id); }

    @JmsListener(destination = "order.placed")
    public void onOrderPlaced(Long orderId) {
        Invoice invoice = dao.createFor(orderId);
        jmsTemplate.convertAndSend("invoice.created", invoice);
    }
}
