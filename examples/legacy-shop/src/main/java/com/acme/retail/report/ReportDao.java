package com.acme.retail.report;

public class ReportDao {
    public void build() {
        jdbcTemplate.query("""
            SELECT c.name, o.status, i.amount, s.carrier
              FROM ORDERS o
              JOIN CUSTOMERS c ON c.id = o.customer_id
              JOIN INVOICES i ON i.order_id = o.id
              JOIN SHIPMENTS s ON s.order_id = o.id
            """, mapper);
    }
}
