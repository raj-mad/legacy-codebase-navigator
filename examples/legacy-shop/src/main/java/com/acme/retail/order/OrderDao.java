package com.acme.retail.order;

public class OrderDao {
    public Order load(Long id) {
        return jdbcTemplate.queryForObject("""
            SELECT o.id, o.status, c.name
              FROM ORDERS o
              JOIN CUSTOMERS c ON c.id = o.customer_id
             WHERE o.id = ?
            """, mapper, id);
    }

    public void insert(Order o) {
        jdbcTemplate.update("INSERT INTO ORDERS (customer_id, status) VALUES (?, 'NEW')");
        jdbcTemplate.update("INSERT INTO ORDER_LINES (order_id, sku, quantity) VALUES (?, ?, ?)");
    }

    public void updateStatus(Long id, String status) {
        jdbcTemplate.update("UPDATE ORDERS SET status = ? WHERE id = ?", status, id);
    }
}
