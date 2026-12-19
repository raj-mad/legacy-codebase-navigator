package com.acme.shop;

import org.springframework.stereotype.Repository;

@Repository
public class OrderRepository {
    public Object find(Long id) {
        jdbcTemplate.query("SELECT * FROM orders WHERE id = ?", mapper);
        jdbcTemplate.update("INSERT INTO order_lines (order_id) VALUES (?)");
        return jdbcTemplate.queryForObject("SELECT email FROM customers WHERE id = ?", String.class);
    }
}
