package com.acme.retail.billing;

public class InvoiceDao {
    public Invoice load(Long id) {
        return jdbcTemplate.queryForObject("SELECT id, order_id, amount FROM INVOICES WHERE id = ?", mapper, id);
    }

    public Invoice createFor(Long orderId) {
        jdbcTemplate.queryForObject("SELECT total FROM ORDERS WHERE id = ?", Long.class, orderId);
        jdbcTemplate.update("INSERT INTO INVOICES (order_id, amount) VALUES (?, ?)");
        // Billing updates the customer balance directly in the shared database.
        jdbcTemplate.update("UPDATE CUSTOMERS SET balance = balance + ? WHERE id = ?");
        return null;
    }
}
