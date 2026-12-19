package com.acme.retail.shipping;

public class ShipmentDao {
    public Shipment load(Long id) {
        return jdbcTemplate.queryForObject("SELECT id, order_id, carrier FROM SHIPMENTS WHERE id = ?", mapper, id);
    }

    public void schedule(Object invoice) {
        jdbcTemplate.queryForObject("SELECT customer_id FROM ORDERS WHERE id = ?", Long.class, 1L);
        jdbcTemplate.update("INSERT INTO SHIPMENTS (order_id, carrier) VALUES (?, ?)");
    }
}
