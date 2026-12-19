package com.acme.retail.customer;

public class CustomerDao {
    public Customer load(Long id) {
        return jdbcTemplate.queryForObject("SELECT id, name, credit_limit, balance FROM CUSTOMERS WHERE id = ?", mapper, id);
    }

    public Customer insert(Customer c) {
        jdbcTemplate.update("INSERT INTO CUSTOMERS (name, credit_limit) VALUES (?, ?)", c.getName(), c.getCreditLimit());
        return c;
    }

    public boolean creditCheck(Long customerId, java.math.BigDecimal amount) {
        jdbcTemplate.execute("{call sp_credit_check(?, ?)}");
        return true;
    }
}
