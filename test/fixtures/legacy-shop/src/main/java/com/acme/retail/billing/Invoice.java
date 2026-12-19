package com.acme.retail.billing;

import com.acme.retail.common.BaseEntity;

@Entity
@Table(name = "INVOICES")
public class Invoice extends BaseEntity {
    private Long orderId;
    private java.math.BigDecimal amount;
}
