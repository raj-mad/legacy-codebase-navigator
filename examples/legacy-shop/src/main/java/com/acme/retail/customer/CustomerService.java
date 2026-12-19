package com.acme.retail.customer;

import org.springframework.stereotype.Service;

@Service
public class CustomerService {
    private final CustomerDao dao;

    public CustomerService(CustomerDao dao) {
        this.dao = dao;
    }

    public Customer find(Long id) { return dao.load(id); }

    public Customer register(Customer c) { return dao.insert(c); }

    public boolean creditOk(Long customerId, java.math.BigDecimal amount) {
        return dao.creditCheck(customerId, amount);
    }
}
