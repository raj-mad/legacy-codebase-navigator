package com.acme.shop;

public class LegacyPricing {
    public String quote(Long id) {
        return jdbcTemplate.queryForObject("SELECT rate FROM price_rules WHERE id = ?", String.class);
    }
}
