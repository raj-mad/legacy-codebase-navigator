package com.acme.retail.customer;

import com.acme.retail.common.BaseEntity;

@Entity
@Table(name = "CUSTOMERS")
public class Customer extends BaseEntity {
    private String name;
    private java.math.BigDecimal creditLimit;
    private java.math.BigDecimal balance;
}
