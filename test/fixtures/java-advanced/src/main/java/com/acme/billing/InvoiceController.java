package com.acme.billing;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(
    value = "/api/v2/invoices",
    produces = "application/json")
public class InvoiceController {

    private static final String PAID_TOPIC = "invoice.paid";

    @RequestMapping(
        method = RequestMethod.POST,
        value = "/{id}/pay")
    public void pay(@PathVariable Long id) {
        kafkaTemplate.send(PAID_TOPIC, id);
    }

    @GetMapping(
        path = {"/{id}", "/by-number/{number}"})
    public Invoice get(@PathVariable Long id) {
        return null;
    }

    @KafkaListener(
        topics = {"invoice.created", "invoice.voided"},
        groupId = "billing")
    public void onInvoiceEvent(String payload) {}
}
