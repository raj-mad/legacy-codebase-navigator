package com.acme.retail.order;

import com.acme.retail.common.BaseEntity;

@Entity
@Table(name = "ORDERS")
public class Order extends BaseEntity {
    private Long customerId;
    private String status;
}
